import { BadRequestException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { Contact, Item } from '../contacts/contacts.entities';
import { invoiceTreatment, lineGross, spreadDiscount } from '../invoices/invoice-rules';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { ACCOUNT_GROUP, AccountType } from '../ledger/entities/ledger.enums';
import { GstTreatment } from '../tax/gst-calculator';
import { GstComputation, GstService } from '../tax/gst.service';
import { OUTSIDE_INDIA } from '../tax/gstin';
import { GstRegistration } from '../tax/tax.entities';

/** One line of a sales document (invoice, credit note) as typed: item or free text. */
export interface SalesLineInput {
  itemId?: string;
  description?: string;
  hsnSac?: string;
  isService?: boolean;
  quantity: number;
  unit?: string;
  unitPricePaise?: number;
  discountPaise?: number;
  taxCode?: string;
  accountId?: string;
}

/** A computed line, ready to store on an invoice or credit note line. */
export interface SalesLineCalc {
  lineNo: number;
  itemId: string | null;
  description: string | null;
  hsnSac: string | null;
  isService: boolean;
  quantity: number;
  unit: string | null;
  unitPricePaise: number;
  discountPaise: number;
  overallDiscountPaise: number;
  taxablePaise: number;
  taxCode: string;
  rateBp: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  amountPaise: number;
  accountId: string;
}

export interface SalesBuildInput {
  organisationId: string;
  entityId: string;
  customerId: string;
  gstRegistrationId: string | null;
  date: string;
  /** New document or a different customer: take treatment and place of supply from the customer. */
  customerChanged: boolean;
  /** Values already on the document (kept when the customer did not change). */
  current: { gstTreatment: GstTreatment | null; placeOfSupply: string | null };
  gstTreatment?: GstTreatment;
  placeOfSupply?: string;
  reverseCharge: boolean;
  overallDiscountPaise: number;
  lines: SalesLineInput[];
  /** System key of the account used when neither the line nor the item names one. */
  defaultAccountKey: 'sales_revenue' | 'sales_returns';
  /** Prefer the item's sales account over the default (invoices yes; return credit notes no). */
  useItemAccount: boolean;
  /** Error code for problems, e.g. `invoice.invalid`. */
  errorCode: string;
  /** Credit notes may go to a customer made inactive since the sale. */
  allowInactive?: boolean;
  /** Word used in messages: 'invoice', 'credit note'. */
  docLabel: string;
  /** Problems found by the caller (dates…), reported together with the builder's. */
  problems?: string[];
}

export interface SalesBuild {
  customer: Contact;
  registration: GstRegistration;
  treatment: GstTreatment;
  lines: SalesLineCalc[];
  gst: GstComputation;
  subtotalPaise: number;
  discountPaise: number;
  overallDiscountPaise: number;
}

/**
 * Shared by invoices and credit notes (Spec 3 §5 form rules): customer and item defaults,
 * line and overall discounts, place of supply, GST through the B2 engine.
 */
@Injectable()
export class SalesBuilder {
  constructor(
    private readonly gst: GstService,
    private readonly accounts: AccountsService,
  ) {}

  async build(manager: EntityManager, input: SalesBuildInput): Promise<SalesBuild> {
    const org = input.organisationId;
    const problems = [...(input.problems ?? [])];
    const customer = await manager.findOne(Contact, {
      where: { id: input.customerId, organisationId: org },
    });
    if (!customer || customer.entityId !== input.entityId)
      throw new BusinessRuleException(
        `${input.errorCode.split('.')[0]}.customer`,
        'Customer not found in this company',
      );
    if (!customer.isCustomer) problems.push(`${customer.displayName} is not marked as a customer`);
    if (!customer.isActive && input.customerChanged && !input.allowInactive)
      problems.push(`${customer.displayName} is inactive`);

    const registration = input.gstRegistrationId
      ? await manager.findOne(GstRegistration, {
          where: { id: input.gstRegistrationId, organisationId: org },
        })
      : await this.gst.primary(manager, org, input.entityId);
    if (!registration || registration.entityId !== input.entityId)
      throw new BusinessRuleException(
        `${input.errorCode.split('.')[0]}.registration`,
        'GST registration not found in this company',
      );

    const lutValid =
      !!registration.lutValidFrom &&
      registration.lutValidFrom <= input.date &&
      (!registration.lutValidTo || input.date <= registration.lutValidTo);
    const treatment =
      input.gstTreatment ??
      (input.customerChanged || !input.current.gstTreatment
        ? invoiceTreatment(customer.gstTreatment, { withPayment: !lutValid })
        : input.current.gstTreatment);
    const placeOfSupply =
      input.placeOfSupply ??
      (treatment.startsWith('export')
        ? OUTSIDE_INDIA
        : input.customerChanged || !input.current.placeOfSupply
          ? (customer.shippingAddress?.stateCode ??
            customer.placeOfSupply ??
            registration.stateCode)
          : input.current.placeOfSupply);

    // Lines: item defaults, gross, discounts.
    const itemIds = [...new Set(input.lines.map((l) => l.itemId).filter((x): x is string => !!x))];
    const items = itemIds.length
      ? await manager
          .getRepository(Item)
          .createQueryBuilder('it')
          .where('it.organisationId = :org AND it.id IN (:...ids)', { org, ids: itemIds })
          .getMany()
      : [];
    const fallback = await this.accounts.resolve(
      manager,
      org,
      input.entityId,
      input.defaultAccountKey,
    );
    const lines: SalesLineCalc[] = input.lines.map((line, index) => {
      const n = index + 1;
      const item = line.itemId ? items.find((i) => i.id === line.itemId) : undefined;
      if (line.itemId && (!item || item.entityId !== input.entityId))
        problems.push(`Line ${n}: item not found`);
      else if (item && !item.isSellable) problems.push(`Line ${n}: ${item.name} is not sold`);
      const taxCode = (line.taxCode ?? item?.taxCode ?? '').toUpperCase();
      if (!taxCode) problems.push(`Line ${n}: choose a GST rate`);
      const unitPrice = line.unitPricePaise ?? item?.salesPricePaise ?? 0;
      const gross = lineGross(line.quantity, unitPrice);
      const discount = line.discountPaise ?? 0;
      if (discount > gross) problems.push(`Line ${n}: discount is more than the line value`);
      return {
        lineNo: n,
        itemId: item?.id ?? null,
        description: line.description ?? item?.salesDescription ?? item?.name ?? null,
        hsnSac: (line.hsnSac ?? item?.hsnSac ?? null) || null,
        isService: line.isService ?? item?.itemType === 'service',
        quantity: line.quantity,
        unit: line.unit ?? item?.unit ?? null,
        unitPricePaise: unitPrice,
        discountPaise: discount,
        overallDiscountPaise: 0,
        taxablePaise: Math.max(0, gross - discount),
        taxCode,
        rateBp: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        cessPaise: 0,
        amountPaise: 0,
        accountId:
          line.accountId ??
          (input.useItemAccount ? item?.salesAccountId : undefined) ??
          fallback?.id ??
          '',
      };
    });
    if (!lines.length) problems.push('Add at least one line');
    problems.push(...(await this.checkIncomeAccounts(manager, input.entityId, org, lines)));

    const afterLine = lines.map((l) => l.taxablePaise);
    const beforeOverall = afterLine.reduce((a, b) => a + b, 0);
    if (input.overallDiscountPaise > beforeOverall)
      problems.push(`Overall discount is more than the ${input.docLabel} value`);
    const overall = Math.min(input.overallDiscountPaise, beforeOverall);
    spreadDiscount(afterLine, overall).forEach((part, i) => {
      lines[i].overallDiscountPaise = part;
      lines[i].taxablePaise -= part;
    });
    if (problems.length) throw new BusinessRulesException(input.errorCode, problems);

    const gst = await this.gst.computeIn(manager, org, {
      entityId: input.entityId,
      gstRegistrationId: registration.id,
      date: input.date,
      direction: 'sale',
      treatment,
      counterpartyGstin: customer.gstin ?? undefined,
      placeOfSupply,
      reverseCharge: input.reverseCharge,
      lines: lines.map((l) => ({
        description: l.description ?? undefined,
        hsnSac: l.hsnSac ?? undefined,
        isService: l.isService,
        quantity: l.quantity,
        taxableValuePaise: l.taxablePaise,
        taxCode: l.taxCode,
      })),
    });
    gst.lines.forEach((r, i) =>
      Object.assign(lines[i], {
        rateBp: r.rateBp,
        cgstPaise: r.cgstPaise,
        sgstPaise: r.sgstPaise,
        igstPaise: r.igstPaise,
        cessPaise: r.cessPaise,
        amountPaise: r.totalPaise,
      }),
    );
    return {
      customer,
      registration,
      treatment,
      lines,
      gst,
      subtotalPaise: lines.reduce((a, l) => a + lineGross(l.quantity, l.unitPricePaise), 0),
      discountPaise: lines.reduce((a, l) => a + l.discountPaise, 0),
      overallDiscountPaise: overall,
    };
  }

  /** Receivable account of a customer: their own, else Accounts receivable. */
  async receivableFor(manager: EntityManager, customer: Contact): Promise<string> {
    if (customer.receivableAccountId) return customer.receivableAccountId;
    const account = await this.accounts.resolve(
      manager,
      customer.organisationId,
      customer.entityId,
      'accounts_receivable',
    );
    if (!account) throw new BadRequestException('No Accounts receivable account in the chart');
    return account.id;
  }

  private async checkIncomeAccounts(
    manager: EntityManager,
    entityId: string,
    org: string,
    lines: SalesLineCalc[],
  ): Promise<string[]> {
    const ids = [...new Set(lines.map((l) => l.accountId).filter(Boolean))];
    const accounts = ids.length
      ? await manager
          .getRepository(Account)
          .createQueryBuilder('a')
          .where('a.organisationId = :org AND a.id IN (:...ids)', { org, ids })
          .getMany()
      : [];
    const problems: string[] = [];
    for (const l of lines) {
      const account = accounts.find((a) => a.id === l.accountId);
      if (!account || account.entityId !== entityId)
        problems.push(`Line ${l.lineNo}: income account not found`);
      else if (!account.isActive)
        problems.push(`Line ${l.lineNo}: account ${account.code} is inactive`);
      else if (ACCOUNT_GROUP[account.accountType as AccountType] !== 'income')
        problems.push(`Line ${l.lineNo}: ${account.code} is not an income account`);
    }
    return problems;
  }
}
