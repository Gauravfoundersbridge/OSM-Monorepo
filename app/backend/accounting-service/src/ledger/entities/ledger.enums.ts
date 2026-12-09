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
}

export enum JournalStatus {
  Draft = 'draft',
  Posted = 'posted',
  Reversed = 'reversed',
}
