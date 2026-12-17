/** Schedule III account types (Spec 3 §4). Values match the `books.account_type` enum. */
export enum AccountType {
  Bank = 'bank',
  Cash = 'cash',
  AccountsReceivable = 'accounts_receivable',
  OtherCurrentAsset = 'other_current_asset',
  Stock = 'stock',
  FixedAsset = 'fixed_asset',
  OtherAsset = 'other_asset',
  InputTax = 'input_tax',
  AccountsPayable = 'accounts_payable',
  CreditCard = 'credit_card',
  OtherCurrentLiability = 'other_current_liability',
  LongTermLiability = 'long_term_liability',
  OutputTax = 'output_tax',
  TdsPayable = 'tds_payable',
  Equity = 'equity',
  Income = 'income',
  OtherIncome = 'other_income',
  CostOfGoodsSold = 'cost_of_goods_sold',
  Expense = 'expense',
  OtherExpense = 'other_expense',
  // Zoho Books India types added in B1 completion (migration 1765353600000).
  PaymentClearing = 'payment_clearing',
  IntangibleAsset = 'intangible_asset',
  NonCurrentAsset = 'non_current_asset',
  DeferredTaxAsset = 'deferred_tax_asset',
  OtherLiability = 'other_liability',
  NonCurrentLiability = 'non_current_liability',
  DeferredTaxLiability = 'deferred_tax_liability',
}

export type AccountGroup = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export const ACCOUNT_GROUP: Record<AccountType, AccountGroup> = {
  [AccountType.Bank]: 'asset',
  [AccountType.Cash]: 'asset',
  [AccountType.AccountsReceivable]: 'asset',
  [AccountType.OtherCurrentAsset]: 'asset',
  [AccountType.Stock]: 'asset',
  [AccountType.FixedAsset]: 'asset',
  [AccountType.OtherAsset]: 'asset',
  [AccountType.InputTax]: 'asset',
  [AccountType.AccountsPayable]: 'liability',
  [AccountType.CreditCard]: 'liability',
  [AccountType.OtherCurrentLiability]: 'liability',
  [AccountType.LongTermLiability]: 'liability',
  [AccountType.OutputTax]: 'liability',
  [AccountType.TdsPayable]: 'liability',
  [AccountType.Equity]: 'equity',
  [AccountType.Income]: 'income',
  [AccountType.OtherIncome]: 'income',
  [AccountType.CostOfGoodsSold]: 'expense',
  [AccountType.Expense]: 'expense',
  [AccountType.OtherExpense]: 'expense',
  [AccountType.PaymentClearing]: 'asset',
  [AccountType.IntangibleAsset]: 'asset',
  [AccountType.NonCurrentAsset]: 'asset',
  [AccountType.DeferredTaxAsset]: 'asset',
  [AccountType.OtherLiability]: 'liability',
  [AccountType.NonCurrentLiability]: 'liability',
  [AccountType.DeferredTaxLiability]: 'liability',
};

/** Display names as Zoho Books (India) shows them, for screens and exports. */
export const ACCOUNT_TYPE_LABEL: Record<AccountType, string> = {
  [AccountType.Bank]: 'Bank',
  [AccountType.Cash]: 'Cash',
  [AccountType.AccountsReceivable]: 'Accounts Receivable',
  [AccountType.OtherCurrentAsset]: 'Other Current Asset',
  [AccountType.Stock]: 'Stock',
  [AccountType.FixedAsset]: 'Fixed Asset',
  [AccountType.OtherAsset]: 'Other Asset',
  [AccountType.InputTax]: 'Input Tax',
  [AccountType.PaymentClearing]: 'Payment Clearing Account',
  [AccountType.IntangibleAsset]: 'Intangible Asset',
  [AccountType.NonCurrentAsset]: 'Non Current Asset',
  [AccountType.DeferredTaxAsset]: 'Deferred Tax Asset',
  [AccountType.AccountsPayable]: 'Accounts Payable',
  [AccountType.CreditCard]: 'Credit Card',
  [AccountType.OtherCurrentLiability]: 'Other Current Liability',
  [AccountType.LongTermLiability]: 'Long Term Liability',
  [AccountType.OtherLiability]: 'Other Liability',
  [AccountType.NonCurrentLiability]: 'Non Current Liability',
  [AccountType.DeferredTaxLiability]: 'Deferred Tax Liability',
  [AccountType.OutputTax]: 'Output Tax',
  [AccountType.TdsPayable]: 'TDS Payable',
  [AccountType.Equity]: 'Equity',
  [AccountType.Income]: 'Income',
  [AccountType.OtherIncome]: 'Other Income',
  [AccountType.CostOfGoodsSold]: 'Cost Of Goods Sold',
  [AccountType.Expense]: 'Expense',
  [AccountType.OtherExpense]: 'Other Expense',
};

/** Assets and expenses carry debit balances; liabilities, equity and income credit. */
export function normalBalance(type: AccountType): 'debit' | 'credit' {
  const group = ACCOUNT_GROUP[type];
  return group === 'asset' || group === 'expense' ? 'debit' : 'credit';
}

export enum ControlKind {
  Party = 'party',
  Platform = 'platform',
  Gateway = 'gateway',
  Courier = 'courier',
  Grn = 'grn',
  Location = 'location',
}

export enum PeriodStatus {
  Open = 'open',
  SoftClosed = 'soft_closed',
  Locked = 'locked',
}

export enum JournalType {
  Sales = 'sales',
  Purchase = 'purchase',
  Receipt = 'receipt',
  Payment = 'payment',
  Contra = 'contra',
  Journal = 'journal',
  Automatic = 'automatic',
  Opening = 'opening',
}

export enum JournalSource {
  Manual = 'manual',
  Automatic = 'automatic',
  Reversal = 'reversal',
  Opening = 'opening',
  Invoice = 'invoice',
  Bill = 'bill',
  Payment = 'payment',
  Receipt = 'receipt',
  Recurring = 'recurring',
  CreditNote = 'credit_note',
  VendorCredit = 'vendor_credit',
  Expense = 'expense',
  PurchaseReceive = 'purchase_receive',
  Bank = 'bank',
  Gst = 'gst',
  Tds = 'tds',
  /** Month-end revaluation of foreign balances (B7). */
  Fx = 'fx',
}

export enum JournalStatus {
  Draft = 'draft',
  Posted = 'posted',
  Reversed = 'reversed',
}
