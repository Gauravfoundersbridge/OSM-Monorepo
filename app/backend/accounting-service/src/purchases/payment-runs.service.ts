import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { OrgContext } from '../common/org-context.service';
import { Contact } from '../contacts/contacts.entities';
import { toCsv } from '../documents/csv';
import { mapLedgerError } from '../ledger/journals.service';
import { NumberingService } from '../ledger/numbering.service';
import { LegalEntity } from '../legal-entities/legal-entity.entity';
import { PaymentsMadeService } from './payments-made.service';
import { bankFileRows, rupees } from './purchase-rules';
import { CreatePaymentRunDto, ListPaymentRunsQuery, PayRunDto } from './purchases.dto';
import { Bill, PaymentRun, PaymentRunItem } from './purchases.entities';

export interface PaymentRunItemView extends PaymentRunItem {
  billNo: string;
  billDate: string;
  dueDate: string;
  balancePaise: number;
  vendorName: string;
  paymentNo: string | null;
}

export interface PaymentRunView extends PaymentRun {
  items: PaymentRunItemView[];
  vendors: number;
  /** Vendors without bank details (the bank file cannot pay them). */
  problems: string[];
}

/**
 * Payment runs (Spec 3 purchases; Zoho has no equivalent): choose bills to pay together
 * (or every open bill due by a date), approve — by someone other than the person who made the
 * run, once logins exist — export the bank's bulk-payment file, and mark it paid, which
 * records one payment per vendor against exactly those bills.
 */
@Injectable()
export class PaymentRunsService {
  constructor(
    private readonly orgContext: OrgContext,
    private readonly numbering: NumberingService,
    private readonly payments: PaymentsMadeService,
  ) {}

  list(organisationId: string, query: ListPaymentRunsQuery) {
    return this.run(organisationId, async (manager) => {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 50;
      const qb = manager
        .getRepository(PaymentRun)
        .createQueryBuilder('r')
        .where('r.organisationId = :org AND r.entityId = :entityId', {
          org: organisationId,
          entityId: query.entityId,
        });
      if (query.status) qb.andWhere('r.status = :status', { status: query.status });
      const [items, total] = await qb
        .orderBy('r.createdAt', 'DESC')
        .skip((page - 1) * pageSize)
        .take(pageSize)
        .getManyAndCount();
      return { items, total, page, pageSize };
    });
  }

  get(organisationId: string, id: string): Promise<PaymentRunView> {
    return this.run(organisationId, async (manager) =>
      this.view(manager, await this.find(manager, organisationId, id)),
    );
  }

  create(organisationId: string, dto: CreatePaymentRunDto, actor: string): Promise<PaymentRunView> {
    return this.run(organisationId, async (manager) => {
      const problems: string[] = [];
      const account = await this.payments.paidThroughAccount(
        manager,
        organisationId,
        dto.entityId,
        dto.paidThroughAccountId,
      );
      if (typeof account === 'string') problems.push(account);
      if (!dto.bills?.length && !dto.dueBy)
        problems.push('Choose the bills, or a due date to take all bills due by then');
      if (problems.length) throw new BusinessRulesException('payment_run.invalid', problems);

      const picks: Array<{ billId: string; amountPaise?: number }> = dto.bills?.length
        ? dto.bills
        : (
            await manager.query(
              `SELECT id FROM books.bills
                WHERE organisation_id = $1 AND entity_id = $2 AND status = 'posted'
                  AND balance_paise > 0 AND due_date <= $3::date
                ORDER BY due_date, bill_date`,
              [organisationId, dto.entityId, dto.dueBy],
            )
          ).map((r: { id: string }) => ({ billId: r.id }));
      const bills = picks.length
        ? await manager
            .getRepository(Bill)
            .createQueryBuilder('b')
            .setLock('pessimistic_write')
            .where('b.organisationId = :org AND b.id IN (:...ids)', {
              org: organisationId,
              ids: picks.map((p) => p.billId),
            })
            .getMany()
        : [];
      const inOtherRuns: Array<{ bill_id: string; run_no: string }> = picks.length
        ? await manager.query(
            `SELECT i.bill_id, r.run_no FROM books.payment_run_items i
               JOIN books.payment_runs r ON r.id = i.payment_run_id
              WHERE i.bill_id = ANY($1) AND r.status IN ('draft', 'approved')`,
            [picks.map((p) => p.billId)],
          )
        : [];
      const items: Array<{ bill: Bill; amountPaise: number }> = [];
      for (const p of picks) {
        const bill = bills.find((b) => b.id === p.billId);
        if (!bill || bill.entityId !== dto.entityId) {
          problems.push(`Bill ${p.billId} not found in this company`);
          continue;
        }
        if (bill.status !== 'posted' || bill.balancePaise <= 0) {
          problems.push(`Bill ${bill.billNo} has nothing left to pay`);
          continue;
        }
        const other = inOtherRuns.find((r) => r.bill_id === bill.id);
        if (other) problems.push(`Bill ${bill.billNo} is already in payment run ${other.run_no}`);
        const amount = p.amountPaise ?? bill.balancePaise;
        if (amount > bill.balancePaise)
          problems.push(
            `Bill ${bill.billNo}: ₹${rupees(amount)} is more than its balance of ₹${rupees(bill.balancePaise)}`,
          );
        if (dto.paymentDate < bill.billDate)
          problems.push(`Bill ${bill.billNo} is dated after the payment date`);
        items.push({ bill, amountPaise: amount });
      }
      if (!items.length && !problems.length) problems.push('No open bills are due by that date');
      if (problems.length) throw new BusinessRulesException('payment_run.invalid', problems);

      const entity = await manager.findOneOrFail(LegalEntity, {
        where: { id: dto.entityId, organisationId },
      });
      await this.numbering.seedDefaults(manager, organisationId, dto.entityId);
      const runNo = await this.numbering.allocate(
        manager,
        organisationId,
        dto.entityId,
        'payment_run',
        dto.paymentDate,
        entity.fyStartMonth,
      );
      const run = await manager.save(
        manager.create(PaymentRun, {
          organisationId,
          entityId: dto.entityId,
          runNo,
          paymentDate: dto.paymentDate,
          paidThroughAccountId: dto.paidThroughAccountId,
          status: 'draft',
          totalPaise: items.reduce((a, i) => a + i.amountPaise, 0),
          notes: dto.notes ?? null,
          createdBy: actor,
        }),
      );
      await manager.save(
        items.map((i) =>
          manager.create(PaymentRunItem, {
            organisationId,
            paymentRunId: run.id,
            billId: i.bill.id,
            vendorId: i.bill.vendorId,
            amountPaise: i.amountPaise,
          }),
        ),
      );
      return this.view(manager, run);
    });
  }

  approve(organisationId: string, id: string, actor: string): Promise<PaymentRunView> {
    return this.run(organisationId, async (manager) => {
      const run = await this.find(manager, organisationId, id, true);
      if (run.status !== 'draft')
        throw new BusinessRuleException('payment_run.not_draft', `This run is ${run.status}`);
      // Maker-checker. Until logins exist every unnamed caller is "system", so only named users are held to it.
      if (actor === run.createdBy && actor !== 'system')
        throw new BusinessRuleException(
          'payment_run.same_person',
          'Someone other than the person who made the run must approve it',
        );
      Object.assign(run, { status: 'approved', approvedBy: actor, approvedAt: new Date() });
      return this.view(manager, await manager.save(run));
    });
  }

  /** The bank's bulk-payment file: one row per vendor. */
  bankFile(organisationId: string, id: string): Promise<{ text: string; fileName: string }> {
    return this.run(organisationId, async (manager) => {
      const run = await this.find(manager, organisationId, id);
      if (run.status !== 'approved' && run.status !== 'paid')
        throw new BusinessRuleException(
          'payment_run.not_approved',
          'Approve the run before exporting the bank file',
        );
      const view = await this.view(manager, run);
      const file = bankFileRows(run.runNo, run.paymentDate, await this.vendorRows(manager, view));
      if (file.problems.length)
        throw new BusinessRulesException('payment_run.bank_details', file.problems);
      return {
        text: toCsv(file.header, file.rows),
        fileName: `${run.runNo.replace(/\//g, '-')}-bank-file.csv`,
      };
    });
  }

  /** Records the payments: one per vendor, against exactly the bills in the run. */
  pay(organisationId: string, id: string, dto: PayRunDto, actor: string): Promise<PaymentRunView> {
    return this.run(organisationId, async (manager) => {
      const run = await this.find(manager, organisationId, id, true);
      if (run.status !== 'approved')
        throw new BusinessRuleException(
          'payment_run.not_approved',
          `Only an approved run is paid (this one is ${run.status})`,
        );
      const items = await manager.find(PaymentRunItem, {
        where: { paymentRunId: run.id, organisationId },
      });
      const byVendor = new Map<string, PaymentRunItem[]>();
      for (const i of items) byVendor.set(i.vendorId, [...(byVendor.get(i.vendorId) ?? []), i]);
      for (const [vendorId, list] of byVendor) {
        const payment = await this.payments.createIn(
          manager,
          organisationId,
          {
            entityId: run.entityId,
            vendorId,
            paymentDate: dto.date ?? run.paymentDate,
            mode: 'bank_transfer',
            referenceNo: dto.referenceNo ?? run.runNo,
            paidThroughAccountId: run.paidThroughAccountId,
            amountPaise: list.reduce((a, i) => a + i.amountPaise, 0),
            allocations: list.map((i) => ({ billId: i.billId, amountPaise: i.amountPaise })),
            notes: `Payment run ${run.runNo}`,
          },
          actor,
          run.id,
        );
        for (const i of list) i.paymentId = payment.id;
        await manager.save(list);
      }
      Object.assign(run, { status: 'paid', paidBy: actor, paidAt: new Date() });
      return this.view(manager, await manager.save(run));
    });
  }

  cancel(organisationId: string, id: string, reason: string): Promise<PaymentRunView> {
    return this.run(organisationId, async (manager) => {
      const run = await this.find(manager, organisationId, id, true);
      if (run.status !== 'draft' && run.status !== 'approved')
        throw new ConflictException(`A ${run.status} run cannot be cancelled`);
      Object.assign(run, { status: 'cancelled', cancelReason: reason });
      return this.view(manager, await manager.save(run));
    });
  }

  private async vendorRows(manager: EntityManager, view: PaymentRunView) {
    const vendors = await manager
      .getRepository(Contact)
      .createQueryBuilder('c')
      .where('c.id IN (:...ids)', { ids: [...new Set(view.items.map((i) => i.vendorId))] })
      .getMany();
    return vendors.map((v) => {
      const list = view.items.filter((i) => i.vendorId === v.id);
      return {
        vendorName: v.displayName,
        accountName: v.bankAccountName,
        accountNumber: v.bankAccountNumber,
        ifsc: v.bankIfsc,
        email: v.email,
        amountPaise: list.reduce((a, i) => a + i.amountPaise, 0),
        billNos: list.map((i) => i.billNo),
      };
    });
  }

  private async view(manager: EntityManager, run: PaymentRun): Promise<PaymentRunView> {
    const rows: Array<Record<string, string>> = await manager.query(
      `SELECT i.id, b.bill_no, b.bill_date::text AS bill_date, b.due_date::text AS due_date,
              b.balance_paise, c.display_name, p.payment_no
         FROM books.payment_run_items i
         JOIN books.bills b ON b.id = i.bill_id
         JOIN books.contacts c ON c.id = i.vendor_id
         LEFT JOIN books.payments_made p ON p.id = i.payment_id
        WHERE i.payment_run_id = $1`,
      [run.id],
    );
    const items = await manager.find(PaymentRunItem, {
      where: { paymentRunId: run.id, organisationId: run.organisationId },
    });
    const views: PaymentRunItemView[] = items
      .map((i) => {
        const r = rows.find((x) => x.id === i.id)!;
        return {
          ...i,
          billNo: r.bill_no,
          billDate: r.bill_date,
          dueDate: r.due_date,
          balancePaise: Number(r.balance_paise),
          vendorName: r.display_name,
          paymentNo: r.payment_no,
        };
      })
      .sort(
        (a, b) => a.vendorName.localeCompare(b.vendorName) || a.dueDate.localeCompare(b.dueDate),
      );
    const view: PaymentRunView = {
      ...run,
      items: views,
      vendors: new Set(items.map((i) => i.vendorId)).size,
      problems: [],
    };
    if (items.length)
      view.problems = bankFileRows(
        run.runNo,
        run.paymentDate,
        await this.vendorRows(manager, view),
      ).problems;
    return view;
  }

  private async find(
    manager: EntityManager,
    organisationId: string,
    id: string,
    lock = false,
  ): Promise<PaymentRun> {
    const qb = manager
      .getRepository(PaymentRun)
      .createQueryBuilder('r')
      .where('r.id = :id AND r.organisationId = :organisationId', { id, organisationId });
    if (lock) qb.setLock('pessimistic_write');
    const run = await qb.getOne();
    if (!run) throw new NotFoundException(`Payment run ${id} not found`);
    return run;
  }

  private run<T>(organisationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.orgContext.run(organisationId, work).catch((error) => {
      throw mapLedgerError(error);
    });
  }
}
