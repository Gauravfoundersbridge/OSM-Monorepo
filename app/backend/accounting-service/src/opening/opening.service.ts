import { randomUUID } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { Invoice, InvoiceLine } from '../invoices/invoice.entities';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { AccountType, JournalSource, JournalType } from '../ledger/entities/ledger.enums';
import { JournalsService, mapLedgerError } from '../ledger/journals.service';
import { Bill, BillLine } from '../purchases/purchases.entities';
import { purchaseTreatment } from '../purchases/purchase-rules';
import { invoiceTreatment } from '../invoices/invoice-rules';
import { addDays } from '../sales/sales-document-rules';
import { OpeningBalance, OpeningBalanceLine } from './opening.entities';
import { DesiredLine, parseOpeningCsv, planOpening } from './opening-rules';

export interface OpeningLineInput {
  accountId: string;
  debitPaise: number;
  creditPaise: number;
  partyId?: string | null;
  docNo?: string | null;
  docDate?: string | null;
  dueDate?: string | null;
  description?: string | null;
}

export interface OpeningLineView extends OpeningBalanceLine {
  accountCode: string;
  accountName: string;
  partyName: string | null;
}

export interface OpeningView extends OpeningBalance {
  lines: OpeningLineView[];
  debitPaise: number;
  creditPaise: number;
  /** For a draft: what posting would do, and what stops it. */
  preview: { plainLines: number; newDocuments: number; problems: string[] } | null;
}

/**
 * Opening balances (B7, Spec 3 §11): the trial balance on the books-begin date with customer
 * and vendor balances bill by bill. Posting checks that debits equal credits and posts one
 * opening journal; each open bill becomes an invoice or bill that can be paid later. A
 * second batch posts only what changed (a correction), never an overwrite.
 */
@Injectable()
export class OpeningService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly journals: JournalsService,
    private readonly accounts: AccountsService,
  ) {}

  list(organisationId: string, entityId: string): Promise<OpeningBalance[]> {
    return this.run(organisationId, (manager) =>
      manager.find(OpeningBalance, {
        where: { organisationId, entityId },
        order: { createdAt: 'DESC' },
      }),
    );
  }

  get(organisationId: string, id: string): Promise<OpeningView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id)),
    );
  }

  create(
    organisationId: string,
    input: {
      entityId: string;
      source?: 'manual' | 'csv' | 'tally';
      fileName?: string | null;
      notes?: string | null;
      lines: OpeningLineInput[];
    },
    actor: string,
  ): Promise<OpeningView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.createIn(manager, organisationId, input, actor)),
    );
  }

  async createIn(
    manager: EntityManager,
    organisationId: string,
    input: {
      entityId: string;
      source?: 'manual' | 'csv' | 'tally';
      fileName?: string | null;
      notes?: string | null;
      lines: OpeningLineInput[];
    },
    actor: string,
  ): Promise<OpeningBalance> {
    const entity = await this.entity(manager, organisationId, input.entityId);
    const [posted] = await manager.query(
      `SELECT 1 FROM books.opening_balances WHERE organisation_id = $1 AND entity_id = $2 AND status = 'posted' LIMIT 1`,
      [organisationId, entity.id],
    );
    const batch = await manager.save(
      manager.create(OpeningBalance, {
        organisationId,
        entityId: entity.id,
        kind: posted ? 'correction' : 'opening',
        status: 'draft',
        asOf: entity.booksBeginDate,
        source: input.source ?? 'manual',
        fileName: input.fileName ?? null,
        notes: input.notes ?? null,
        journalId: null,
        postedAt: null,
        postedBy: null,
        createdBy: actor,
      }),
    );
    await this.saveLines(manager, batch, input.lines);
    return batch;
  }

  /** Reads the CSV template into a draft; rows whose account or party is unknown are refused. */
  importCsv(
    organisationId: string,
    input: { entityId: string; fileName?: string; content: string },
    actor: string,
  ): Promise<OpeningView> {
    return this.run(organisationId, async (manager) => {
      await this.entity(manager, organisationId, input.entityId);
      const { rows, problems } = parseOpeningCsv(input.content);
      const accounts = await manager.find(Account, {
        where: { organisationId, entityId: input.entityId },
      });
      const contacts = await manager.find(Contact, {
        where: { organisationId, entityId: input.entityId },
      });
      const lines: OpeningLineInput[] = [];
      for (const r of rows) {
        const account =
          (r.accountCode &&
            accounts.find((a) => a.code.toLowerCase() === r.accountCode.toLowerCase())) ||
          (r.accountName &&
            accounts.find((a) => a.name.toLowerCase() === r.accountName.toLowerCase()));
        if (!account) {
          problems.push(`Row ${r.row}: no account ${r.accountCode || r.accountName} in the chart`);
          continue;
        }
        let partyId: string | null = null;
        if (r.party) {
          const party = contacts.find((c) => c.displayName.toLowerCase() === r.party.toLowerCase());
          if (!party) {
            problems.push(
              `Row ${r.row}: no customer or vendor named "${r.party}" (add them first, or import from Tally)`,
            );
            continue;
          }
          partyId = party.id;
        }
        lines.push({
          accountId: account.id,
          debitPaise: r.debitPaise,
          creditPaise: r.creditPaise,
          partyId,
          docNo: r.docNo || null,
          docDate: r.docDate || null,
          dueDate: r.dueDate || null,
          description: r.description || null,
        });
      }
      if (problems.length) throw new BusinessRulesException('opening.csv', problems);
      if (!lines.length)
        throw new BusinessRuleException('opening.empty', 'The file has no balances');
      const batch = await this.createIn(
        manager,
        organisationId,
        { entityId: input.entityId, source: 'csv', fileName: input.fileName ?? null, lines },
        actor,
      );
      return this.view(manager, batch);
    });
  }

  replaceLines(
    organisationId: string,
    id: string,
    lines: OpeningLineInput[],
    notes?: string | null,
  ): Promise<OpeningView> {
    return this.run(organisationId, async (manager) => {
      const batch = await this.find(manager, organisationId, id);
      this.assertDraft(batch);
      await manager.delete(OpeningBalanceLine, { organisationId, openingId: batch.id });
      await this.saveLines(manager, batch, lines);
      if (notes !== undefined) {
        batch.notes = notes;
        await manager.save(batch);
      }
      return this.view(manager, batch);
    });
  }

  remove(organisationId: string, id: string): Promise<void> {
    return this.run(organisationId, async (manager) => {
      const batch = await this.find(manager, organisationId, id);
      this.assertDraft(batch);
      await manager.query(
        `UPDATE books.tally_imports SET opening_id = NULL WHERE organisation_id = $1 AND opening_id = $2`,
        [organisationId, id],
      );
      await manager.delete(OpeningBalanceLine, { organisationId, openingId: id });
      await manager.delete(OpeningBalance, { organisationId, id });
    });
  }

  post(organisationId: string, id: string, actor: string): Promise<OpeningView> {
    return this.run(organisationId, async (manager) => {
      const batch = await this.find(manager, organisationId, id);
      this.assertDraft(batch);
      const entity = await this.entity(manager, organisationId, batch.entityId);
      const lines = await this.lines(manager, batch);
      const { plan, problems } = await this.plan(manager, batch, lines);
      if (problems.length) throw new BusinessRulesException('opening.invalid', problems);
      if (!plan.lines.length && !plan.newDocs.length)
        throw new BusinessRuleException(
          'opening.nothing',
          'Nothing to post: these balances are already in the books',
        );
      const registration = plan.newDocs.length
        ? (
            await manager.query(
              `SELECT id FROM books.gst_registrations WHERE organisation_id = $1 AND entity_id = $2 AND is_active ORDER BY created_at LIMIT 1`,
              [organisationId, entity.id],
            )
          )[0]
        : null;
      if (plan.newDocs.length && !registration)
        throw new BusinessRuleException(
          'opening.registration',
          'Add the GST registration first (Tax › GST Registrations): opening invoices and bills belong to one',
        );
      const offset = await this.accounts.resolve(
        manager,
        organisationId,
        entity.id,
        'opening_balance_offset',
      );
      if (!offset)
        throw new BusinessRuleException(
          'opening.account',
          'No Opening balance adjustments account in the chart',
        );

      const docIds = new Map<DesiredLine, string>(plan.newDocs.map((d) => [d, randomUUID()]));
      const journalLines = [
        ...plan.lines.map((l) => ({
          accountId: l.accountId,
          debitPaise: l.netPaise > 0 ? l.netPaise : 0,
          creditPaise: l.netPaise < 0 ? -l.netPaise : 0,
          partyId: l.partyId ?? undefined,
          description:
            batch.kind === 'correction' ? 'Opening balance correction' : 'Opening balance',
        })),
        ...plan.newDocs.map((d) => ({
          accountId: d.accountId,
          debitPaise: d.netPaise > 0 ? d.netPaise : 0,
          creditPaise: d.netPaise < 0 ? -d.netPaise : 0,
          partyId: d.partyId ?? undefined,
          subLedgerKind: d.doc!.kind,
          subLedgerId: docIds.get(d)!,
          description: `Opening ${d.doc!.kind} ${d.doc!.no}`,
        })),
      ];
      const journal = await this.journals.postNew(
        manager,
        organisationId,
        {
          entityId: entity.id,
          journalDate: batch.asOf,
          narration:
            batch.kind === 'correction' ? 'Opening balance correction' : 'Opening balances',
          type: JournalType.Opening,
          sourceKind: JournalSource.Opening,
          sourceId: batch.id,
          lines: journalLines,
        },
        actor,
        {},
      );
      for (const d of plan.newDocs) {
        const line = lines.find(
          (l) =>
            l.accountId === d.accountId &&
            l.partyId === d.partyId &&
            l.docNo?.toLowerCase() === d.doc!.no.toLowerCase(),
        )!;
        const docId = docIds.get(d)!;
        const party = await manager.findOneOrFail(Contact, {
          where: { id: d.partyId!, organisationId },
        });
        const amount = Math.abs(d.netPaise);
        const docDate = line.docDate ?? addDays(batch.asOf, -1);
        const dueDate = line.dueDate ?? docDate;
        if (d.doc!.kind === 'invoice')
          await this.openingInvoice(manager, {
            id: docId,
            organisationId,
            entity,
            registrationId: registration.id,
            party,
            no: d.doc!.no,
            docDate,
            dueDate,
            amount,
            offsetId: offset.id,
            journalId: journal.id,
            actor,
          });
        else
          await this.openingBill(manager, {
            id: docId,
            organisationId,
            entity,
            registrationId: registration.id,
            party,
            no: d.doc!.no,
            docDate,
            dueDate,
            amount,
            offsetId: offset.id,
            journalId: journal.id,
            actor,
          });
        line.docId = docId;
        await manager.save(line);
      }
      Object.assign(batch, {
        status: 'posted',
        journalId: journal.id,
        postedAt: new Date(),
        postedBy: actor,
      });
      await manager.save(batch);
      return this.view(manager, batch);
    });
  }

  // ---------------- internals ----------------

  private async saveLines(
    manager: EntityManager,
    batch: OpeningBalance,
    input: OpeningLineInput[],
  ): Promise<void> {
    const accounts = new Map(
      (
        await manager.find(Account, {
          where: { organisationId: batch.organisationId, entityId: batch.entityId },
        })
      ).map((a) => [a.id, a]),
    );
    let auto = 0;
    const rows = input.map((l, i) => {
      const account = accounts.get(l.accountId);
      const kind =
        account?.accountType === AccountType.AccountsReceivable
          ? 'invoice'
          : account?.accountType === AccountType.AccountsPayable
            ? 'bill'
            : null;
      let docNo = l.docNo?.trim() || null;
      if (kind && l.partyId && !docNo) {
        auto += 1;
        docNo = `OB-${batch.asOf.replace(/-/g, '')}-${auto}`;
      }
      return manager.create(OpeningBalanceLine, {
        organisationId: batch.organisationId,
        openingId: batch.id,
        lineNo: i + 1,
        accountId: l.accountId,
        debitPaise: l.debitPaise ?? 0,
        creditPaise: l.creditPaise ?? 0,
        partyId: l.partyId ?? null,
        docKind: kind && l.partyId ? kind : null,
        docNo: kind && l.partyId ? docNo : null,
        docDate: kind && l.partyId ? (l.docDate ?? addDays(batch.asOf, -1)) : null,
        dueDate: kind && l.partyId ? (l.dueDate ?? l.docDate ?? addDays(batch.asOf, -1)) : null,
        docId: null,
        description: l.description ?? null,
      });
    });
    const problems: string[] = [];
    rows.forEach((r, i) => {
      if (!accounts.has(r.accountId))
        problems.push(`Line ${i + 1}: account not found in this company`);
      if (r.debitPaise > 0 === r.creditPaise > 0)
        problems.push(`Line ${i + 1}: enter a debit or a credit above zero`);
    });
    if (problems.length) throw new BusinessRulesException('opening.invalid', problems);
    await manager.save(rows);
  }

  private async plan(manager: EntityManager, batch: OpeningBalance, lines: OpeningBalanceLine[]) {
    const org = batch.organisationId;
    const accounts = new Map(
      (
        await manager.find(Account, { where: { organisationId: org, entityId: batch.entityId } })
      ).map((a) => [a.id, a]),
    );
    const partyIds = [...new Set(lines.map((l) => l.partyId).filter((x): x is string => !!x))];
    const parties = new Map(
      (partyIds.length
        ? await manager.query(
            `SELECT id, display_name, is_customer, is_vendor, currency, entity_id FROM books.contacts WHERE organisation_id = $1 AND id = ANY($2::uuid[])`,
            [org, partyIds],
          )
        : []
      ).map((p: { id: string }) => [p.id, p]),
    ) as Map<
      string,
      {
        display_name: string;
        is_customer: boolean;
        is_vendor: boolean;
        currency: string;
        entity_id: string;
      }
    >;
    const problems: string[] = [];
    if (!lines.length) problems.push('Add at least one balance');
    for (const l of lines) {
      const a = accounts.get(l.accountId);
      const at = `Line ${l.lineNo}`;
      if (!a) {
        problems.push(`${at}: account not found`);
        continue;
      }
      if (!a.isActive) problems.push(`${at}: ${a.code} ${a.name} is inactive`);
      const party = l.partyId ? parties.get(l.partyId) : null;
      if (l.partyId && (!party || party.entity_id !== batch.entityId))
        problems.push(`${at}: customer or vendor not found in this company`);
      if (party && party.currency !== 'INR')
        problems.push(
          `${at}: ${party.display_name} deals in ${party.currency}; foreign opening balances come in a later phase`,
        );
      if (a.accountType === AccountType.AccountsReceivable) {
        if (!l.partyId)
          problems.push(`${at}: ${a.name} needs the customer (one line per open invoice)`);
        else if (party && !party.is_customer)
          problems.push(`${at}: ${party.display_name} is not a customer`);
        if (l.creditPaise > 0)
          problems.push(
            `${at}: a customer who paid in advance goes on Customer advances, not ${a.name}`,
          );
      }
      if (a.accountType === AccountType.AccountsPayable) {
        if (!l.partyId) problems.push(`${at}: ${a.name} needs the vendor (one line per open bill)`);
        else if (party && !party.is_vendor)
          problems.push(`${at}: ${party.display_name} is not a vendor`);
        if (l.debitPaise > 0)
          problems.push(`${at}: an advance to a vendor goes on Vendor advances, not ${a.name}`);
      }
      if (l.docDate && l.docDate > batch.asOf)
        problems.push(`${at}: document date ${l.docDate} is after the books start (${batch.asOf})`);
    }
    const posted: Array<{ account_id: string; party_id: string | null; net: string }> =
      await manager.query(
        `SELECT jl.account_id, jl.party_id, sum(jl.debit_base_paise - jl.credit_base_paise)::bigint AS net
         FROM books.journal_lines jl JOIN books.journals j ON j.id = jl.journal_id
        WHERE j.organisation_id = $1 AND j.entity_id = $2 AND j.source_kind = 'opening' AND j.status = 'posted'
        GROUP BY jl.account_id, jl.party_id`,
        [org, batch.entityId],
      );
    const docs: Array<{ kind: 'invoice' | 'bill'; party_id: string; no: string; net: string }> =
      await manager.query(
        `SELECT 'invoice' AS kind, customer_id AS party_id, invoice_no AS no, total_paise AS net FROM books.invoices
        WHERE organisation_id = $1 AND entity_id = $2 AND source = 'opening' AND status = 'posted'
       UNION ALL
       SELECT 'bill', vendor_id, bill_no, -total_paise FROM books.bills
        WHERE organisation_id = $1 AND entity_id = $2 AND source = 'opening' AND status = 'posted'`,
        [org, batch.entityId],
      );
    const plan = planOpening(
      lines.map((l) => ({
        accountId: l.accountId,
        partyId: l.partyId,
        netPaise: l.debitPaise - l.creditPaise,
        doc: l.docKind && l.docNo ? { kind: l.docKind, no: l.docNo } : null,
      })),
      posted.map((p) => ({
        accountId: p.account_id,
        partyId: p.party_id,
        netPaise: Number(p.net),
      })),
      docs.map((d) => ({ kind: d.kind, partyId: d.party_id, no: d.no, netPaise: Number(d.net) })),
    );
    problems.push(...plan.problems);
    return { plan, problems };
  }

  private async openingInvoice(
    manager: EntityManager,
    d: {
      id: string;
      organisationId: string;
      entity: LegalEntity;
      registrationId: string;
      party: Contact;
      no: string;
      docDate: string;
      dueDate: string;
      amount: number;
      offsetId: string;
      journalId: string;
      actor: string;
    },
  ): Promise<void> {
    const taken = await manager.findOne(Invoice, {
      where: { organisationId: d.organisationId, entityId: d.entity.id, invoiceNo: d.no },
    });
    if (taken)
      throw new BusinessRuleException(
        'opening.invoice_no',
        `Invoice number ${d.no} is already used in Books`,
      );
    await manager.save(
      manager.create(Invoice, {
        id: d.id,
        organisationId: d.organisationId,
        entityId: d.entity.id,
        gstRegistrationId: d.registrationId,
        customerId: d.party.id,
        invoiceNo: d.no,
        invoiceDate: d.docDate,
        dueDate: d.dueDate,
        paymentTermsDays: null,
        referenceNo: null,
        status: 'posted',
        gstTreatment: invoiceTreatment(d.party.gstTreatment),
        placeOfSupply: d.party.placeOfSupply ?? d.entity.stateCode,
        customerGstin: d.party.gstin,
        reverseCharge: false,
        supplyType: null,
        gstr1Table: null,
        billingAddress: d.party.billingAddress,
        shippingAddress: d.party.shippingAddress,
        currency: 'INR',
        subtotalPaise: d.amount,
        discountPaise: 0,
        overallDiscountPaise: 0,
        taxablePaise: d.amount,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        cessPaise: 0,
        roundOffPaise: 0,
        totalPaise: d.amount,
        balancePaise: d.amount,
        collectedVia: null,
        externalId: null,
        orderRef: null,
        einvoiceRequired: false,
        ewayBillRequired: false,
        customerNotes: null,
        terms: null,
        source: 'opening',
        sourceDocumentId: null,
        recurringProfileId: null,
        remindersStopped: false,
        remindersStopReason: null,
        clonedFromId: null,
        journalId: d.journalId,
        postedAt: new Date(),
        postedBy: d.actor,
        sentAt: null,
        createdBy: d.actor,
      }),
    );
    await manager.save(
      manager.create(InvoiceLine, {
        organisationId: d.organisationId,
        invoiceId: d.id,
        lineNo: 1,
        itemId: null,
        description: 'Opening balance',
        hsnSac: null,
        isService: true,
        quantity: 1,
        unit: null,
        unitPricePaise: d.amount,
        discountPaise: 0,
        overallDiscountPaise: 0,
        taxablePaise: d.amount,
        taxCode: 'GST0',
        rateBp: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        cessPaise: 0,
        amountPaise: d.amount,
        accountId: d.offsetId,
        sourceLineId: null,
      }),
    );
  }

  private async openingBill(
    manager: EntityManager,
    d: {
      id: string;
      organisationId: string;
      entity: LegalEntity;
      registrationId: string;
      party: Contact;
      no: string;
      docDate: string;
      dueDate: string;
      amount: number;
      offsetId: string;
      journalId: string;
      actor: string;
    },
  ): Promise<void> {
    const [taken] = await manager.query(
      `SELECT 1 FROM books.bills WHERE organisation_id = $1 AND entity_id = $2 AND vendor_id = $3 AND lower(bill_no) = lower($4) AND status <> 'void'`,
      [d.organisationId, d.entity.id, d.party.id, d.no],
    );
    if (taken)
      throw new BusinessRuleException(
        'opening.bill_no',
        `${d.party.displayName} already has a bill ${d.no}`,
      );
    const msme = d.party.msmeType === 'micro' || d.party.msmeType === 'small';
    await manager.save(
      manager.create(Bill, {
        id: d.id,
        organisationId: d.organisationId,
        entityId: d.entity.id,
        gstRegistrationId: d.registrationId,
        vendorId: d.party.id,
        referenceNo: null,
        gstTreatment: purchaseTreatment(d.party.gstTreatment).treatment,
        placeOfSupply: d.party.placeOfSupply ?? d.entity.stateCode,
        vendorGstin: d.party.gstin,
        reverseCharge: false,
        supplyType: null,
        currency: 'INR',
        subtotalPaise: d.amount,
        discountPaise: 0,
        overallDiscountPaise: 0,
        taxablePaise: d.amount,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        cessPaise: 0,
        roundOffPaise: 0,
        totalPaise: d.amount,
        notes: 'Opening balance',
        billNo: d.no,
        billDate: d.docDate,
        dueDate: d.dueDate,
        paymentTermsDays: null,
        status: 'posted',
        purchaseOrderId: null,
        itcPaise: 0,
        tdsSection: null,
        tdsRateBp: 0,
        tdsBasePaise: 0,
        tdsPaise: 0,
        tdsDeductionId: null,
        payablePaise: d.amount,
        appliedPaise: 0,
        balancePaise: d.amount,
        msmeDueDate: msme ? addDays(d.docDate, 45) : null,
        matchStatus: 'not_applicable',
        matchNote: null,
        source: 'opening',
        externalRefs: {},
        journalId: d.journalId,
        postedAt: new Date(),
        postedBy: d.actor,
        createdBy: d.actor,
      }),
    );
    await manager.save(
      manager.create(BillLine, {
        organisationId: d.organisationId,
        billId: d.id,
        lineNo: 1,
        itemId: null,
        description: 'Opening balance',
        hsnSac: null,
        isService: true,
        quantity: 1,
        unit: null,
        unitPricePaise: d.amount,
        discountPaise: 0,
        overallDiscountPaise: 0,
        taxablePaise: d.amount,
        taxCode: 'GST0',
        rateBp: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        cessPaise: 0,
        amountPaise: d.amount,
        itcPaise: 0,
        itcBlocked: false,
        accountId: d.offsetId,
        externalRefs: {},
        purchaseOrderLineId: null,
        receiveLineId: null,
        landedCostReceiveId: null,
      }),
    );
  }

  private async view(manager: EntityManager, batch: OpeningBalance): Promise<OpeningView> {
    const lines = await this.lines(manager, batch);
    const accounts = new Map(
      (
        await manager.find(Account, {
          where: { organisationId: batch.organisationId, entityId: batch.entityId },
        })
      ).map((a) => [a.id, a]),
    );
    const partyIds = [...new Set(lines.map((l) => l.partyId).filter((x): x is string => !!x))];
    const names = new Map<string, string>(
      partyIds.length
        ? (
            await manager.query(
              `SELECT id, display_name FROM books.contacts WHERE organisation_id = $1 AND id = ANY($2::uuid[])`,
              [batch.organisationId, partyIds],
            )
          ).map((r: { id: string; display_name: string }) => [r.id, r.display_name])
        : [],
    );
    let preview: OpeningView['preview'] = null;
    if (batch.status === 'draft') {
      const { plan, problems } = await this.plan(manager, batch, lines);
      preview = { plainLines: plan.lines.length, newDocuments: plan.newDocs.length, problems };
    }
    return {
      ...batch,
      lines: lines.map((l) => ({
        ...l,
        accountCode: accounts.get(l.accountId)?.code ?? '',
        accountName: accounts.get(l.accountId)?.name ?? '',
        partyName: l.partyId ? (names.get(l.partyId) ?? null) : null,
      })),
      debitPaise: lines.reduce((t, l) => t + l.debitPaise, 0),
      creditPaise: lines.reduce((t, l) => t + l.creditPaise, 0),
      preview,
    };
  }

  private lines(manager: EntityManager, batch: OpeningBalance): Promise<OpeningBalanceLine[]> {
    return manager.find(OpeningBalanceLine, {
      where: { organisationId: batch.organisationId, openingId: batch.id },
      order: { lineNo: 'ASC' },
    });
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
  ): Promise<OpeningBalance> {
    const batch = await manager.findOne(OpeningBalance, { where: { id, organisationId } });
    if (!batch) throw new NotFoundException(`Opening balance ${id} not found`);
    return batch;
  }

  private assertDraft(batch: OpeningBalance): void {
    if (batch.status !== 'draft')
      throw new BusinessRuleException(
        'opening.posted',
        'This batch is posted; make a correction batch instead',
      );
  }

  private async entity(
    manager: EntityManager,
    organisationId: string,
    entityId: string,
  ): Promise<LegalEntity> {
    const entity = await manager.findOne(LegalEntity, { where: { id: entityId, organisationId } });
    if (!entity) throw new NotFoundException(`Legal entity ${entityId} not found`);
    return entity;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}
