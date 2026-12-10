import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BusinessRuleException, BusinessRulesException } from '../common/books-errors';
import { Contact, Item } from '../contacts/contacts.entities';
import { lineGross, spreadDiscount } from '../invoices/invoice-rules';
import { AccountsService } from '../ledger/accounts.service';
import { Account } from '../ledger/entities/account.entity';
import { ACCOUNT_GROUP, AccountType } from '../ledger/entities/ledger.enums';
import { GstTreatment } from '../tax/gst-calculator';
import { GstComputation, GstService } from '../tax/gst.service';
import { OUTSIDE_INDIA } from '../tax/gstin';
import { GstRegistration } from '../tax/tax.entities';
import { purchaseTreatment } from './purchase-rules';

/** One purchase line as typed: an item or free text. */
export interface PurchaseLineInput {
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
  itcBlocked?: boolean;
  externalRefs?: Record<string, string>;
}

/** A computed line, ready to store on a PO, bill or vendor credit line. */
export interface PurchaseLineCalc {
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
  itcPaise: number;
  itcBlocked: boolean;
  accountId: string;
  externalRefs: Record<string, string>;
}

export interface PurchaseBuildInput {
  organisationId: string;
  entityId: string;
  vendorId: string;
  gstRegistrationId: string | null;
  date: string;
  /** New document or another vendor: treatment, place of supply and reverse charge from the vendor. */
  vendorChanged: boolean;
  current: {
    gstTreatment: GstTreatment | null;
    placeOfSupply: string | null;
    reverseCharge: boolean | null;
  };
  gstTreatment?: GstTreatment;
  placeOfSupply?: string;
  reverseCharge?: boolean;
  overallDiscountPaise: number;
  lines: PurchaseLineInput[];
  /** Error code for problems, e.g. `bill.invalid`. */
  errorCode: string;
  /** Word used in messages: 'bill', 'purchase order', 'vendor credit'. */
  docLabel: string;
  /** Vendor credits may go to a vendor made inactive since the bill. */
  allowInactive?: boolean;
  /** Problems found by the caller (dates…), reported together with the builder's. */
  problems?: string[];
}

export interface PurchaseBuild {
  vendor: Contact;
  registration: GstRegistration;
  treatment: GstTreatment;
  reverseCharge: boolean;
  lines: PurchaseLineCalc[];
  gst: GstComputation;
  subtotalPaise: number;
  discountPaise: number;
  overallDiscountPaise: number;
}

/** Account types a purchase line may debit: costs and assets, never money or tax accounts. */
const COST_TYPES: ReadonlySet<AccountType> = new Set([
  AccountType.Stock,
  AccountType.FixedAsset,
  AccountType.IntangibleAsset,
  AccountType.OtherCurrentAsset,
  AccountType.OtherAsset,
  AccountType.NonCurrentAsset,
]);

/**
 * Shared by purchase orders, bills and vendor credits: vendor and item defaults (purchase
 * price, description, account), discounts, place of supply (where we receive: our state;
 * imports: outside India) and GST through the B2 engine (input credit, blocked credit,
 * reverse charge).
 */
@Injectable()
export class PurchaseBuilder {
  constructor(
    private readonly gst: GstService,
    private readonly accounts: AccountsService,
  ) {}

  async build(manager: EntityManager, input: PurchaseBuildInput): Promise<PurchaseBuild> {
    const org = input.organisationId;
    const prefix = input.errorCode.split('.')[0];
    const problems = [...(input.problems ?? [])];
    const vendor = await manager.findOne(Contact, {
      where: { id: input.vendorId, organisationId: org },
    });
    if (!vendor || vendor.entityId !== input.entityId)
      throw new BusinessRuleException(`${prefix}.vendor`, 'Vendor not found in this company');
    if (!vendor.isVendor) problems.push(`${vendor.displayName} is not marked as a vendor`);
    if (!vendor.isActive && input.vendorChanged && !input.allowInactive)
      problems.push(`${vendor.displayName} is inactive`);

    const registration = input.gstRegistrationId
      ? await manager.findOne(GstRegistration, {
          where: { id: input.gstRegistrationId, organisationId: org },
        })
      : await this.gst.primary(manager, org, input.entityId);
    if (!registration || registration.entityId !== input.entityId)
      throw new BusinessRuleException(
        `${prefix}.registration`,
        'GST registration not found in this company',
      );

    const fromVendor = purchaseTreatment(vendor.gstTreatment);
    const fresh = input.vendorChanged || !input.current.gstTreatment;
    const treatment =
      input.gstTreatment ?? (fresh ? fromVendor.treatment : input.current.gstTreatment!);
    const reverseCharge =
      input.reverseCharge ??
      (fresh ? fromVendor.reverseCharge : (input.current.reverseCharge ?? false));
    // We are the recipient: place of supply is our state; imports are outside India.
    const placeOfSupply =
      input.placeOfSupply ??
      (treatment === 'export_with_payment'
        ? OUTSIDE_INDIA
        : fresh || !input.current.placeOfSupply
          ? registration.stateCode
          : input.current.placeOfSupply);

    const itemIds = [...new Set(input.lines.map((l) => l.itemId).filter((x): x is string => !!x))];
    const items = itemIds.length
      ? await manager
          .getRepository(Item)
          .createQueryBuilder('it')
          .where('it.organisationId = :org AND it.id IN (:...ids)', { org, ids: itemIds })
          .getMany()
      : [];
    const inventory = await this.accounts.resolve(manager, org, input.entityId, 'inventory');
    const otherExpenses = await this.accounts.resolve(
      manager,
      org,
      input.entityId,
      'other_expenses',
    );
    const lines: PurchaseLineCalc[] = input.lines.map((line, index) => {
      const n = index + 1;
      const item = line.itemId ? items.find((i) => i.id === line.itemId) : undefined;
      if (line.itemId && (!item || item.entityId !== input.entityId))
        problems.push(`Line ${n}: item not found`);
      else if (item && !item.isPurchasable) problems.push(`Line ${n}: ${item.name} is not bought`);
      const taxCode = (line.taxCode ?? item?.taxCode ?? '').toUpperCase();
      if (!taxCode) problems.push(`Line ${n}: choose a GST rate`);
      const isService = line.isService ?? item?.itemType === 'service';
      const unitPrice = line.unitPricePaise ?? item?.purchasePricePaise ?? 0;
      const gross = lineGross(line.quantity, unitPrice);
      const discount = line.discountPaise ?? 0;
      if (discount > gross) problems.push(`Line ${n}: discount is more than the line value`);
      return {
        lineNo: n,
        itemId: item?.id ?? null,
        description: line.description ?? item?.purchaseDescription ?? item?.name ?? null,
        hsnSac: (line.hsnSac ?? item?.hsnSac ?? null) || null,
        isService,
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
        itcPaise: 0,
        itcBlocked: line.itcBlocked ?? false,
        accountId:
          line.accountId ??
          item?.purchaseAccountId ??
          (isService ? otherExpenses?.id : inventory?.id) ??
          '',
        externalRefs: line.externalRefs ?? {},
      };
    });
    if (!lines.length) problems.push('Add at least one line');
    problems.push(...(await this.checkCostAccounts(manager, input.entityId, org, lines)));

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
      direction: 'purchase',
      treatment,
      counterpartyGstin: vendor.gstin ?? undefined,
      placeOfSupply,
      reverseCharge,
      lines: lines.map((l) => ({
        description: l.description ?? undefined,
        hsnSac: l.hsnSac ?? undefined,
        isService: l.isService,
        quantity: l.quantity,
        taxableValuePaise: l.taxablePaise,
        taxCode: l.taxCode,
        itcBlocked: l.itcBlocked,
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
        itcPaise: r.itcPaise,
      }),
    );
    return {
      vendor,
      registration,
      treatment,
      reverseCharge,
      lines,
      gst,
      subtotalPaise: lines.reduce((a, l) => a + lineGross(l.quantity, l.unitPricePaise), 0),
      discountPaise: lines.reduce((a, l) => a + l.discountPaise, 0),
      overallDiscountPaise: overall,
    };
  }

  /** Payable account of a vendor: their own, else Accounts payable. */
  async payableFor(manager: EntityManager, vendor: Contact): Promise<string> {
    if (vendor.payableAccountId) return vendor.payableAccountId;
    return this.systemAccount(manager, vendor, 'accounts_payable', 'Accounts payable');
  }

  async systemAccount(
    manager: EntityManager,
    doc: { organisationId: string; entityId: string },
    key: string,
    name: string,
  ): Promise<string> {
    const account = await this.accounts.resolve(manager, doc.organisationId, doc.entityId, key);
    if (!account)
      throw new BusinessRuleException('purchase.account', `No ${name} account in the chart`);
    return account.id;
  }

  /** Accounts a purchase line may debit: expenses, cost of goods, inventory and other assets. */
  async checkCostAccounts(
    manager: EntityManager,
    entityId: string,
    org: string,
    lines: Array<{ lineNo: number; accountId: string }>,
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
      const type = account?.accountType as AccountType | undefined;
      if (!account || account.entityId !== entityId)
        problems.push(`Line ${l.lineNo}: account not found`);
      else if (!account.isActive)
        problems.push(`Line ${l.lineNo}: account ${account.code} is inactive`);
      else if (ACCOUNT_GROUP[type!] !== 'expense' && !COST_TYPES.has(type!))
        problems.push(
          `Line ${l.lineNo}: ${account.code} ${account.name} is not an expense, cost or asset account`,
        );
    }
    return problems;
  }
}
