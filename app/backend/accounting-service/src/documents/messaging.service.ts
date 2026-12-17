import { GstSupport } from '../gst/gst-support.service';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { Invoice } from '../invoices/invoice.entities';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { CreditNote, PaymentReceived } from '../receivables/receivables.entities';
import { SalesDocument } from '../sales/sales-documents.entities';
import { todayInIndia } from '../tax/tax-rates.service';
import { MessageChannel, MessageTemplateRow, OutboundMessage } from './messaging.entities';
import { formatDateIn } from './pdf-layouts';
import {
  DEFAULT_TEMPLATES,
  MessageTemplate,
  renderTemplate,
  TEMPLATE_FIELDS,
  TEMPLATE_KEYS,
  TemplateKey,
  unknownFields,
} from './templates';

/** Hands a queued message to whoever delivers it (SES, a WhatsApp provider…). */
export interface MessageSender {
  readonly provider: string;
  deliver(
    message: OutboundMessage,
  ): Promise<{ status: 'queued' | 'sent' | 'failed'; providerRef?: string; error?: string }>;
}

/**
 * Until the platform's notification service delivers email and WhatsApp, messages stay
 * queued in Books' sending log. Swapping this for a real sender needs no other change.
 */
export class NoProviderSender implements MessageSender {
  readonly provider = 'none';
  async deliver(): Promise<{ status: 'queued' }> {
    return { status: 'queued' };
  }
}

export const MESSAGE_SENDER = 'BOOKS_MESSAGE_SENDER';

export interface SendInput {
  entityId: string;
  channel: MessageChannel;
  documentKind: TemplateKey;
  /** The document; for a statement, the customer. */
  documentId: string;
  to?: string[];
  cc?: string[];
  subject?: string;
  body?: string;
  attachPdf?: boolean;
  periodFrom?: string;
  periodTo?: string;
}

export interface MessageDraft {
  channel: MessageChannel;
  to: string[];
  subject: string;
  body: string;
  documentNo: string | null;
  customerId: string | null;
  customerName: string;
}

export interface TemplateView extends MessageTemplate {
  key: TemplateKey;
  isDefault: boolean;
  /** The `{{fields}}` this template may use. */
  fields: readonly string[];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+?[0-9]{10,15}$/;
const inr = (paise: number) =>
  `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Templates, drafts and the sending log for documents and reminders (B3e). */
@Injectable()
export class MessagingService {
  private readonly logger = new Logger(MessagingService.name);

  constructor(
    private readonly orgContext: OrgContext,
    @Inject(MESSAGE_SENDER) private readonly sender: MessageSender,
    private readonly gst: GstSupport,
  ) {}

  // ---------- templates ----------

  templates(org: string, entityId: string): Promise<TemplateView[]> {
    return this.orgContext.run(org, async (manager) => {
      const rows = await manager.find(MessageTemplateRow, {
        where: { organisationId: org, entityId },
      });
      return TEMPLATE_KEYS.map((key) => {
        const own = rows.find((r) => r.templateKey === key);
        return own
          ? {
              key,
              subject: own.subject,
              body: own.body,
              isDefault: false,
              fields: TEMPLATE_FIELDS[key],
            }
          : { key, ...DEFAULT_TEMPLATES[key], isDefault: true, fields: TEMPLATE_FIELDS[key] };
      });
    });
  }

  saveTemplate(
    org: string,
    entityId: string,
    key: TemplateKey,
    template: MessageTemplate,
    actor: string,
  ): Promise<TemplateView> {
    return this.orgContext.run(org, async (manager) => {
      const problems: string[] = [];
      if (!template.subject.trim()) problems.push('Enter a subject');
      if (!template.body.trim()) problems.push('Enter the message');
      const unknown = unknownFields(key, template);
      if (unknown.length)
        problems.push(
          `Not available in this template: ${unknown.map((f) => `{{${f}}}`).join(', ')}`,
        );
      if (problems.length) throw new BusinessRulesException('template.invalid', problems);
      await this.assertEntity(manager, org, entityId);
      const existing = await manager.findOne(MessageTemplateRow, {
        where: { organisationId: org, entityId, templateKey: key },
      });
      const row =
        existing ??
        manager.create(MessageTemplateRow, { organisationId: org, entityId, templateKey: key });
      Object.assign(row, {
        subject: template.subject.trim(),
        body: template.body,
        updatedBy: actor,
      });
      const saved = await manager.save(row);
      return {
        key,
        subject: saved.subject,
        body: saved.body,
        isDefault: false,
        fields: TEMPLATE_FIELDS[key],
      };
    });
  }

  resetTemplate(org: string, entityId: string, key: TemplateKey): Promise<TemplateView> {
    return this.orgContext.run(org, async (manager) => {
      await manager.delete(MessageTemplateRow, { organisationId: org, entityId, templateKey: key });
      return { key, ...DEFAULT_TEMPLATES[key], isDefault: true, fields: TEMPLATE_FIELDS[key] };
    });
  }

  // ---------- drafts and sending ----------

  /** What the send dialog starts with: the customer's address and the filled template. */
  draft(
    org: string,
    input: Omit<SendInput, 'to' | 'cc' | 'subject' | 'body'>,
  ): Promise<MessageDraft> {
    return this.orgContext.run(org, async (manager) => {
      const facts = await this.facts(manager, org, input);
      const template = await this.templateFor(manager, org, input.entityId, input.documentKind);
      const rendered = renderTemplate(template, facts.values);
      return {
        channel: input.channel,
        to:
          input.channel === 'email'
            ? facts.email
              ? [facts.email]
              : []
            : facts.phone
              ? [facts.phone]
              : [],
        subject: rendered.subject,
        body: rendered.body,
        documentNo: facts.documentNo,
        customerId: facts.customerId,
        customerName: facts.customerName,
      };
    });
  }

  send(org: string, input: SendInput, actor: string): Promise<OutboundMessage> {
    return this.orgContext.run(org, (manager) => this.sendIn(manager, org, input, actor));
  }

  /** Records the message in the sending log and hands it to the sender (inside a transaction). */
  async sendIn(
    manager: EntityManager,
    org: string,
    input: SendInput & { reminderRuleId?: string },
    actor: string,
  ): Promise<OutboundMessage> {
    // Reminders go out for invoices already with the customer; a first send needs the IRN.
    if (input.documentKind === 'invoice' && input.documentId && !input.reminderRuleId)
      await this.gst.assertIrnBeforeSend(manager, org, input.documentId);
    const facts = await this.facts(manager, org, input);
    const template = await this.templateFor(manager, org, input.entityId, input.documentKind);
    const rendered = renderTemplate(template, facts.values);
    const to = (input.to ?? (input.channel === 'email' ? [facts.email] : [facts.phone]))
      .map((x) => (x ?? '').trim())
      .filter(Boolean);
    const cc = (input.cc ?? []).map((x) => x.trim()).filter(Boolean);
    const problems: string[] = [];
    if (!to.length)
      problems.push(
        input.channel === 'email'
          ? `${facts.customerName} has no email address: enter one`
          : `${facts.customerName} has no phone number: enter one`,
      );
    for (const address of [...to, ...cc]) {
      if (input.channel === 'email' && !EMAIL.test(address))
        problems.push(`"${address}" is not an email address`);
      if (input.channel === 'whatsapp' && !PHONE.test(address.replace(/[\s-]/g, '')))
        problems.push(`"${address}" is not a phone number (10 to 15 digits, + allowed)`);
    }
    if (to.length + cc.length > 10) problems.push('At most 10 recipients');
    if (input.channel === 'whatsapp' && cc.length) problems.push('WhatsApp has no copies (cc)');
    if (problems.length) throw new BusinessRulesException('message.invalid', problems);
    const message = await manager.save(
      manager.create(OutboundMessage, {
        organisationId: org,
        entityId: input.entityId,
        channel: input.channel,
        to: input.channel === 'whatsapp' ? to.map((t) => t.replace(/[\s-]/g, '')) : to,
        cc,
        subject: (input.subject ?? rendered.subject).replace(/[\r\n]+/g, ' ').slice(0, 300),
        body: input.body ?? rendered.body,
        documentKind: input.documentKind,
        documentId: input.documentId,
        documentNo: facts.documentNo,
        customerId: facts.customerId,
        attachPdf: input.attachPdf ?? true,
        periodFrom: input.periodFrom ?? null,
        periodTo: input.periodTo ?? null,
        reminderRuleId: input.reminderRuleId ?? null,
        status: 'queued',
        provider: this.sender.provider,
        createdBy: actor,
      }),
    );
    try {
      const outcome = await this.sender.deliver(message);
      Object.assign(message, {
        status: outcome.status,
        providerRef: outcome.providerRef ?? null,
        error: outcome.error ?? null,
        sentAt: outcome.status === 'sent' ? new Date() : null,
      });
    } catch (error) {
      this.logger.error(
        `Message ${message.id} could not be handed over: ${(error as Error).message}`,
      );
      Object.assign(message, { status: 'failed', error: (error as Error).message.slice(0, 500) });
    }
    const saved = await manager.save(message);
    // A document counts as sent once the message actually went (not while only queued).
    if (saved.status === 'sent' && input.documentKind === 'invoice')
      await manager.query(
        `UPDATE books.invoices SET sent_at = now() WHERE id = $1 AND organisation_id = $2 AND sent_at IS NULL`,
        [input.documentId, org],
      );
    return saved;
  }

  list(
    org: string,
    query: {
      entityId: string;
      documentId?: string;
      status?: string;
      page?: number;
      pageSize?: number;
    },
  ): Promise<{ items: OutboundMessage[]; total: number; page: number; pageSize: number }> {
    return this.orgContext.run(org, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const qb = manager
        .getRepository(OutboundMessage)
        .createQueryBuilder('m')
        .where('m.organisationId = :org AND m.entityId = :entityId', {
          org,
          entityId: query.entityId,
        });
      if (query.documentId) qb.andWhere('m.documentId = :documentId', query);
      if (query.status) qb.andWhere('m.status = :status', query);
      const [items, total] = await qb
        .orderBy('m.createdAt', 'DESC')
        .skip((page - 1) * pageSize)
        .take(pageSize)
        .getManyAndCount();
      return { items, total, page, pageSize };
    });
  }

  // ---------- internals ----------

  private async templateFor(
    manager: EntityManager,
    org: string,
    entityId: string,
    key: TemplateKey,
  ) {
    const own = await manager.findOne(MessageTemplateRow, {
      where: { organisationId: org, entityId, templateKey: key },
    });
    return own ? { subject: own.subject, body: own.body } : DEFAULT_TEMPLATES[key];
  }

  /** Customer, number and template values for a document. */
  private async facts(
    manager: EntityManager,
    org: string,
    input: Pick<SendInput, 'entityId' | 'documentKind' | 'documentId' | 'periodFrom' | 'periodTo'>,
  ): Promise<{
    customerId: string;
    customerName: string;
    email: string | null;
    phone: string | null;
    documentNo: string | null;
    values: Record<string, string | number | null>;
  }> {
    const entity = await this.assertEntity(manager, org, input.entityId);
    const values: Record<string, string | number | null> = {
      companyName: entity.legalName || entity.name,
    };
    let customerId: string;
    let documentNo: string | null = null;
    const notFound = () =>
      new NotFoundException(`${input.documentKind} ${input.documentId} not found`);
    switch (input.documentKind) {
      case 'invoice':
      case 'reminder': {
        const inv = await manager.findOne(Invoice, {
          where: { id: input.documentId, organisationId: org },
        });
        if (!inv || inv.entityId !== input.entityId) throw notFound();
        if (inv.status !== 'posted')
          throw new BusinessRuleException('message.not_posted', 'Only posted invoices can be sent');
        customerId = inv.customerId;
        documentNo = inv.invoiceNo;
        const late = Math.max(0, daysBetween(inv.dueDate, todayInIndia()));
        Object.assign(values, {
          documentNo,
          date: formatDateIn(inv.invoiceDate),
          amount: inr(inv.totalPaise),
          balance: inr(inv.balancePaise),
          dueDate: formatDateIn(inv.dueDate),
          daysOverdue: late,
        });
        break;
      }
      case 'credit_note': {
        const cn = await manager.findOne(CreditNote, {
          where: { id: input.documentId, organisationId: org },
        });
        if (!cn || cn.entityId !== input.entityId) throw notFound();
        if (cn.status !== 'posted')
          throw new BusinessRuleException(
            'message.not_posted',
            'Only posted credit notes can be sent',
          );
        customerId = cn.customerId;
        documentNo = cn.creditNoteNo;
        Object.assign(values, {
          documentNo,
          date: formatDateIn(cn.creditNoteDate),
          amount: inr(cn.totalPaise),
        });
        break;
      }
      case 'payment_receipt': {
        const p = await manager.findOne(PaymentReceived, {
          where: { id: input.documentId, organisationId: org },
        });
        if (!p || p.entityId !== input.entityId) throw notFound();
        if (p.status !== 'posted')
          throw new BusinessRuleException('message.not_posted', 'This payment is void');
        customerId = p.customerId;
        documentNo = p.paymentNo;
        Object.assign(values, {
          documentNo,
          date: formatDateIn(p.paymentDate),
          amount: inr(p.amountPaise),
        });
        break;
      }
      case 'statement': {
        if (!input.periodFrom || !input.periodTo)
          throw new BusinessRuleException(
            'message.period',
            'A statement needs its period (from and to)',
          );
        customerId = input.documentId;
        const [row] = await manager.query(
          `SELECT COALESCE((SELECT sum(balance_paise) FROM books.invoices WHERE organisation_id = $1 AND customer_id = $2 AND status = 'posted'), 0) AS balance`,
          [org, customerId],
        );
        Object.assign(values, {
          periodFrom: formatDateIn(input.periodFrom),
          periodTo: formatDateIn(input.periodTo),
          balance: inr(Number(row.balance)),
        });
        break;
      }
      default: {
        const d = await manager.findOne(SalesDocument, {
          where: { id: input.documentId, organisationId: org },
        });
        if (!d || d.entityId !== input.entityId || d.kind !== input.documentKind) throw notFound();
        if (d.status === 'draft')
          throw new BusinessRuleException(
            'message.not_posted',
            'Issue the document before sending it',
          );
        customerId = d.customerId;
        documentNo = d.documentNo;
        Object.assign(values, {
          documentNo,
          date: formatDateIn(d.documentDate),
          amount: inr(d.totalPaise),
          expiryDate: formatDateIn(d.expiryDate),
        });
      }
    }
    const customer = await manager.findOne(Contact, {
      where: { id: customerId, organisationId: org },
    });
    if (!customer || customer.entityId !== input.entityId)
      throw new NotFoundException('Customer not found');
    values.customerName = customer.displayName;
    const phone = customer.phone ?? customer.billingAddress?.phone ?? null;
    return {
      customerId,
      customerName: customer.displayName,
      email: customer.email ?? customer.contactPersons?.find((c) => c.email)?.email ?? null,
      phone,
      documentNo,
      values,
    };
  }

  private async assertEntity(
    manager: EntityManager,
    org: string,
    entityId: string,
  ): Promise<LegalEntity> {
    const entity = await manager.findOne(LegalEntity, {
      where: { id: entityId, organisationId: org },
    });
    if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
    return entity;
  }
}

function daysBetween(from: string, to: string): number {
  const d = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  return Math.round((d(to) - d(from)) / 86_400_000);
}
