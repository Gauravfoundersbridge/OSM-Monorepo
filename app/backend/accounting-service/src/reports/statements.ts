import { AccountType } from '../ledger/entities/ledger.enums';
import { ReportRow, RowStyle } from './report-model';

/**
 * Profit and loss, balance sheet and cash flow (Spec 3 §16 "Business overview"), built
 * from per-account balances so they always tie to the trial balance. Pure: the service
 * reads the ledger, these functions lay out the rows. Amounts are paise, one value per
 * column; rows carry `values`, the service turns them into cells.
 */

export interface AccountInfo {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  parentId: string | null;
  schedule3: string | null;
  systemKey: string | null;
}

/** Debit-positive net per account, one number per column. */
export type Balances = Map<string, number[]>;

export interface StatementRow extends Omit<ReportRow, 'cells'> {
  values: number[];
  /** A parent account with nothing of its own: its amount is left blank (its total follows). */
  blank?: boolean;
}

export type StatementFormat = 'standard' | 'schedule3';

const T = AccountType;
const zeros = (n: number) => Array.from({ length: n }, () => 0);
const add = (a: number[], b: number[]) => a.map((x, i) => x + (b[i] ?? 0));
const neg = (a: number[]) => a.map((x) => -x);
const sub = (a: number[], b: number[]) => a.map((x, i) => x - (b[i] ?? 0));
const isZero = (a: number[]) => a.every((x) => x === 0);

interface Section {
  key: string;
  label: string;
  /** Accounts in this section. */
  accounts: AccountInfo[];
  /** +1 shows debit-positive nets (assets, expenses); −1 credit-positive (income, liabilities). */
  sign: 1 | -1;
}

/**
 * Account rows of a section: accounts nested under their parents (when the parent is in
 * the same section), a "Total for" row after each parent with children, and the
 * section's own amounts. Zero accounts are left out unless `showZero`.
 */
function accountRows(
  section: Section,
  balances: Balances,
  n: number,
  level: number,
  showZero: boolean,
): { rows: StatementRow[]; total: number[] } {
  const inSection = new Map(section.accounts.map((a) => [a.id, a]));
  const children = new Map<string | null, AccountInfo[]>();
  for (const a of section.accounts) {
    const parent = a.parentId && inSection.has(a.parentId) ? a.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), a]);
  }
  for (const list of children.values()) list.sort((x, y) => x.code.localeCompare(y.code));
  const own = (a: AccountInfo) => (balances.get(a.id) ?? zeros(n)).map((x) => x * section.sign);
  const rows: StatementRow[] = [];
  let total = zeros(n);

  const walk = (a: AccountInfo, depth: number): number[] => {
    const mine = own(a);
    const kids = children.get(a.id) ?? [];
    const start = rows.length;
    rows.push({
      key: `acct:${a.id}`,
      label: a.name,
      accountCode: a.code,
      level: level + depth,
      style: 'account',
      values: mine,
      drill: { kind: 'ledger', accountId: a.id },
    });
    let sum = mine;
    for (const kid of kids) sum = add(sum, walk(kid, depth + 1));
    const hasKidRows = rows.length > start + 1;
    if (hasKidRows && isZero(mine)) rows[start].blank = true;
    if (hasKidRows)
      rows.push({
        key: `sub:${a.id}`,
        label: `Total for ${a.name}`,
        level: level + depth,
        style: 'subtotal',
        values: sum,
      });
    if (!showZero && isZero(sum) && !hasKidRows) rows.splice(start);
    return sum;
  };
  for (const top of children.get(null) ?? []) total = add(total, walk(top, 0));
  return { rows, total };
}

function sectionBlock(
  section: Section,
  balances: Balances,
  n: number,
  level: number,
  showZero: boolean,
  totalLabel?: string,
): { rows: StatementRow[]; total: number[] } {
  const body = accountRows(section, balances, n, level + 1, showZero);
  const rows: StatementRow[] = [
    { key: `sec:${section.key}`, label: section.label, level, style: 'section', values: zeros(n) },
    ...body.rows,
    {
      key: `tot:${section.key}`,
      label: totalLabel ?? `Total for ${section.label}`,
      level,
      style: 'subtotal',
      values: body.total,
    },
  ];
  return { rows, total: body.total };
}

const byTypes = (accounts: AccountInfo[], types: AccountType[]) =>
  accounts.filter((a) => types.includes(a.type));

// ---------------------------------------------------------------- profit and loss

/** Zoho Books' P&L layout: operating income, COGS, gross profit, expenses, non-operating. */
export function profitAndLoss(
  accounts: AccountInfo[],
  balances: Balances,
  n: number,
  format: StatementFormat,
  showZero: boolean,
): { rows: StatementRow[]; netProfit: number[] } {
  return format === 'schedule3'
    ? scheduleIIIProfitAndLoss(accounts, balances, n, showZero)
    : standardProfitAndLoss(accounts, balances, n, showZero);
}

function standardProfitAndLoss(
  accounts: AccountInfo[],
  balances: Balances,
  n: number,
  showZero: boolean,
): { rows: StatementRow[]; netProfit: number[] } {
  const block = (key: string, label: string, types: AccountType[], sign: 1 | -1) =>
    sectionBlock(
      { key, label, accounts: byTypes(accounts, types), sign },
      balances,
      n,
      0,
      showZero,
    );
  const income = block('income', 'Operating Income', [T.Income], -1);
  const cogs = block('cogs', 'Cost of Goods Sold', [T.CostOfGoodsSold], 1);
  const gross = sub(income.total, cogs.total);
  const opex = block('opex', 'Operating Expense', [T.Expense], 1);
  const operating = sub(gross, opex.total);
  const otherIncome = block('other_income', 'Non Operating Income', [T.OtherIncome], -1);
  const otherExpense = block('other_expense', 'Non Operating Expense', [T.OtherExpense], 1);
  const net = sub(add(operating, otherIncome.total), otherExpense.total);
  const result = (
    key: string,
    label: string,
    values: number[],
    formula: string,
    style: RowStyle = 'total',
  ) => ({
    key,
    label,
    level: 0,
    style,
    values,
    formula,
  });
  return {
    rows: [
      ...income.rows,
      ...cogs.rows,
      result('gross_profit', 'Gross Profit', gross, 'Operating income − cost of goods sold'),
      ...opex.rows,
      result('operating_profit', 'Operating Profit', operating, 'Gross profit − operating expense'),
      ...otherIncome.rows,
      ...otherExpense.rows,
      result(
        'net_profit',
        'Net Profit/Loss',
        net,
        'Operating profit + non operating income − non operating expense',
        'grand_total',
      ),
    ],
    netProfit: net,
  };
}

/** Schedule III (Division I) line codes for the P&L, in print order. */
export const SCHEDULE3_PL = {
  income: [
    ['PL.RevenueFromOperations', 'I. Revenue from operations'],
    ['PL.OtherIncome', 'II. Other income'],
  ],
  expenses: [
    ['PL.CostOfMaterialsConsumed', 'Cost of materials consumed'],
    ['PL.PurchasesOfStockInTrade', 'Purchases of stock-in-trade'],
    [
      'PL.ChangesInInventories',
      'Changes in inventories of finished goods, work-in-progress and stock-in-trade',
    ],
    ['PL.EmployeeBenefits', 'Employee benefits expense'],
    ['PL.FinanceCosts', 'Finance costs'],
    ['PL.DepreciationAndAmortisation', 'Depreciation and amortisation expense'],
    ['PL.OtherExpenses', 'Other expenses'],
  ],
  tax: [['PL.TaxExpense', 'Tax expense']],
} as const;

const PL_FALLBACK: Partial<Record<AccountType, string>> = {
  [T.Income]: 'PL.RevenueFromOperations',
  [T.OtherIncome]: 'PL.OtherIncome',
  [T.CostOfGoodsSold]: 'PL.CostOfMaterialsConsumed',
  [T.Expense]: 'PL.OtherExpenses',
  [T.OtherExpense]: 'PL.OtherExpenses',
};

const PL_CODES = new Set<string>(
  [...SCHEDULE3_PL.income, ...SCHEDULE3_PL.expenses, ...SCHEDULE3_PL.tax].map(([c]) => c),
);

/** The Schedule III line an account prints on (its own mapping, else by its type). */
export function plLineOf(a: AccountInfo): string | null {
  if (a.schedule3 && PL_CODES.has(a.schedule3)) return a.schedule3;
  return PL_FALLBACK[a.type] ?? null;
}

function lineBlocks(
  lines: ReadonlyArray<readonly [string, string]>,
  accounts: AccountInfo[],
  lineOf: (a: AccountInfo) => string | null,
  sign: 1 | -1,
  balances: Balances,
  n: number,
  level: number,
  showZero: boolean,
): { rows: StatementRow[]; total: number[] } {
  const rows: StatementRow[] = [];
  let total = zeros(n);
  for (const [code, label] of lines) {
    const mine = accounts.filter((a) => lineOf(a) === code);
    const body = accountRows(
      { key: code, label, accounts: mine, sign },
      balances,
      n,
      level + 1,
      showZero,
    );
    total = add(total, body.total);
    if (!showZero && !body.rows.length) continue;
    rows.push(
      { key: `line:${code}`, label, level, style: 'subtotal', values: body.total },
      ...body.rows,
    );
  }
  return { rows, total };
}

function scheduleIIIProfitAndLoss(
  accounts: AccountInfo[],
  balances: Balances,
  n: number,
  showZero: boolean,
): { rows: StatementRow[]; netProfit: number[] } {
  const pl = accounts.filter((a) => plLineOf(a));
  const income = lineBlocks(SCHEDULE3_PL.income, pl, plLineOf, -1, balances, n, 0, showZero);
  const expenses = lineBlocks(SCHEDULE3_PL.expenses, pl, plLineOf, 1, balances, n, 1, showZero);
  const beforeTax = sub(income.total, expenses.total);
  const tax = lineBlocks(SCHEDULE3_PL.tax, pl, plLineOf, 1, balances, n, 0, showZero);
  const net = sub(beforeTax, tax.total);
  return {
    rows: [
      ...income.rows,
      {
        key: 'total_income',
        label: 'III. Total income (I + II)',
        level: 0,
        style: 'total',
        values: income.total,
        formula: 'Revenue from operations + other income',
      },
      { key: 'sec:expenses', label: 'IV. Expenses', level: 0, style: 'section', values: zeros(n) },
      ...expenses.rows,
      {
        key: 'total_expenses',
        label: 'Total expenses (IV)',
        level: 0,
        style: 'total',
        values: expenses.total,
        formula: 'Sum of the expense lines',
      },
      {
        key: 'profit_before_tax',
        label: 'V. Profit before tax (III − IV)',
        level: 0,
        style: 'total',
        values: beforeTax,
        formula: 'Total income − total expenses',
      },
      ...tax.rows,
      {
        key: 'net_profit',
        label: 'Profit for the period',
        level: 0,
        style: 'grand_total',
        values: net,
        formula: 'Profit before tax − tax expense',
      },
    ],
    netProfit: net,
  };
}

// ---------------------------------------------------------------- balance sheet

/**
 * Earnings that sit in equity on a balance sheet: profit of earlier fiscal years
 * (retained earnings, as Zoho and Tally show without a closing entry) and of the current
 * fiscal year up to the date. Credit-positive, one value per column.
 */
export interface Earnings {
  prior: number[];
  current: number[];
}

/** The account that carries earlier years' profit: retained earnings, else the first equity account. */
export function retainedEarningsAccount(accounts: AccountInfo[]): AccountInfo | null {
  return (
    accounts.find((a) => a.systemKey === 'retained_earnings') ??
    [...accounts].sort((x, y) => x.code.localeCompare(y.code)).find((a) => a.type === T.Equity) ??
    null
  );
}

const BS_TYPES = {
  cash: [T.Cash],
  bank: [T.Bank],
  receivable: [T.AccountsReceivable],
  otherCurrentAssets: [T.OtherCurrentAsset, T.InputTax, T.PaymentClearing],
  stock: [T.Stock],
  fixed: [T.FixedAsset],
  otherAssets: [T.OtherAsset, T.IntangibleAsset, T.NonCurrentAsset, T.DeferredTaxAsset],
  currentLiabilities: [
    T.AccountsPayable,
    T.CreditCard,
    T.OtherCurrentLiability,
    T.OutputTax,
    T.TdsPayable,
  ],
  longTermLiabilities: [
    T.LongTermLiability,
    T.NonCurrentLiability,
    T.OtherLiability,
    T.DeferredTaxLiability,
  ],
  equity: [T.Equity],
};

/** Balances with earlier years' profit added to the retained earnings account (debit-positive). */
function withPriorEarnings(
  accounts: AccountInfo[],
  balances: Balances,
  earnings: Earnings,
  n: number,
): { balances: Balances; synthetic: AccountInfo | null } {
  const out = new Map(balances);
  const target = retainedEarningsAccount(accounts);
  if (target) {
    out.set(target.id, sub(out.get(target.id) ?? zeros(n), earnings.prior));
    return { balances: out, synthetic: null };
  }
  const synthetic: AccountInfo = {
    id: 'retained_earnings',
    code: '',
    name: 'Retained earnings',
    type: T.Equity,
    parentId: null,
    schedule3: 'BS.EQ.OtherEquity',
    systemKey: 'retained_earnings',
  };
  out.set(synthetic.id, neg(earnings.prior));
  return { balances: out, synthetic };
}

export function balanceSheet(
  accounts: AccountInfo[],
  balances: Balances,
  earnings: Earnings,
  n: number,
  format: StatementFormat,
  showZero: boolean,
): { rows: StatementRow[]; totalAssets: number[]; totalLiabilitiesAndEquity: number[] } {
  const prepared = withPriorEarnings(accounts, balances, earnings, n);
  const all = prepared.synthetic ? [...accounts, prepared.synthetic] : accounts;
  return format === 'schedule3'
    ? scheduleIIIBalanceSheet(all, prepared.balances, earnings, n, showZero)
    : standardBalanceSheet(all, prepared.balances, earnings, n, showZero);
}

function currentEarningsRow(earnings: Earnings, level: number): StatementRow {
  return {
    key: 'current_year_earnings',
    label: 'Current Year Earnings',
    level,
    style: 'account',
    values: earnings.current,
    formula: 'Net profit from the start of the fiscal year to the date (the profit and loss)',
    drill: { kind: 'report', code: 'profit_and_loss', params: {} },
  };
}

function standardBalanceSheet(
  accounts: AccountInfo[],
  balances: Balances,
  earnings: Earnings,
  n: number,
  showZero: boolean,
): { rows: StatementRow[]; totalAssets: number[]; totalLiabilitiesAndEquity: number[] } {
  const block = (key: string, label: string, types: AccountType[], sign: 1 | -1, level: number) =>
    sectionBlock(
      { key, label, accounts: byTypes(accounts, types), sign },
      balances,
      n,
      level,
      showZero,
    );
  const head = (key: string, label: string, level: number): StatementRow => ({
    key,
    label,
    level,
    style: 'section',
    values: zeros(n),
  });

  const cash = block('cash', 'Cash', BS_TYPES.cash, 1, 2);
  const bank = block('bank', 'Bank', BS_TYPES.bank, 1, 2);
  const receivable = block('receivable', 'Accounts Receivable', BS_TYPES.receivable, 1, 2);
  const otherCurrent = block(
    'other_current_assets',
    'Other current assets',
    BS_TYPES.otherCurrentAssets,
    1,
    2,
  );
  const stock = block('stock', 'Stock', BS_TYPES.stock, 1, 2);
  const currentAssets = [cash, bank, receivable, otherCurrent, stock].reduce(
    (t, b) => add(t, b.total),
    zeros(n),
  );
  const fixed = block('fixed_assets', 'Fixed Assets', BS_TYPES.fixed, 1, 1);
  const otherAssets = block('other_assets', 'Other Assets', BS_TYPES.otherAssets, 1, 1);
  const totalAssets = add(add(currentAssets, fixed.total), otherAssets.total);

  const currentLiabilities = block(
    'current_liabilities',
    'Current Liabilities',
    BS_TYPES.currentLiabilities,
    -1,
    2,
  );
  const longTerm = block(
    'long_term_liabilities',
    'Long Term Liabilities',
    BS_TYPES.longTermLiabilities,
    -1,
    2,
  );
  const liabilities = add(currentLiabilities.total, longTerm.total);
  const equityBody = accountRows(
    { key: 'equity', label: 'Equities', accounts: byTypes(accounts, BS_TYPES.equity), sign: -1 },
    balances,
    n,
    2,
    showZero,
  );
  const equity = add(equityBody.total, earnings.current);
  const totalLE = add(liabilities, equity);

  const rows: StatementRow[] = [
    head('sec:assets', 'Assets', 0),
    head('sec:current_assets', 'Current Assets', 1),
    ...cash.rows,
    ...bank.rows,
    ...receivable.rows,
    ...otherCurrent.rows,
    ...stock.rows,
    {
      key: 'tot:current_assets',
      label: 'Total Current Assets',
      level: 1,
      style: 'subtotal',
      values: currentAssets,
    },
    ...fixed.rows,
    ...otherAssets.rows,
    {
      key: 'total_assets',
      label: 'Total Assets',
      level: 0,
      style: 'grand_total',
      values: totalAssets,
    },
    head('sec:liabilities_equities', 'Liabilities & Equities', 0),
    head('sec:liabilities', 'Liabilities', 1),
    ...currentLiabilities.rows,
    ...longTerm.rows,
    {
      key: 'tot:liabilities',
      label: 'Total Liabilities',
      level: 1,
      style: 'subtotal',
      values: liabilities,
    },
    head('sec:equities', 'Equities', 1),
    ...equityBody.rows,
    currentEarningsRow(earnings, 2),
    { key: 'tot:equities', label: 'Total Equities', level: 1, style: 'subtotal', values: equity },
    {
      key: 'total_liabilities_equities',
      label: 'Total Liabilities & Equities',
      level: 0,
      style: 'grand_total',
      values: totalLE,
    },
  ];
  return { rows, totalAssets, totalLiabilitiesAndEquity: totalLE };
}

/** Schedule III (Division I) balance sheet lines, in print order. */
export const SCHEDULE3_BS = {
  shareholders: [
    ['BS.EQ.ShareCapital', '(a) Share capital'],
    ['BS.EQ.OtherEquity', '(b) Reserves and surplus'],
  ],
  nonCurrentLiabilities: [
    ['BS.NCL.LongTermBorrowings', '(a) Long-term borrowings'],
    ['BS.NCL.DeferredTaxLiabilities', '(b) Deferred tax liabilities (net)'],
    ['BS.NCL.OtherLongTermLiabilities', '(c) Other long-term liabilities'],
    ['BS.NCL.LongTermProvisions', '(d) Long-term provisions'],
  ],
  currentLiabilities: [
    ['BS.CL.ShortTermBorrowings', '(a) Short-term borrowings'],
    ['BS.CL.TradePayables', '(b) Trade payables'],
    ['BS.CL.OtherCurrentLiabilities', '(c) Other current liabilities'],
    ['BS.CL.ShortTermProvisions', '(d) Short-term provisions'],
  ],
  nonCurrentAssets: [
    ['BS.NCA.PropertyPlantEquipment', '(a) Property, plant and equipment'],
    ['BS.NCA.IntangibleAssets', '(b) Intangible assets'],
    ['BS.NCA.NonCurrentInvestments', '(c) Non-current investments'],
    ['BS.NCA.DeferredTaxAssets', '(d) Deferred tax assets (net)'],
    ['BS.NCA.LongTermLoansAndAdvances', '(e) Long-term loans and advances'],
    ['BS.NCA.OtherNonCurrentAssets', '(f) Other non-current assets'],
  ],
  currentAssets: [
    ['BS.CA.CurrentInvestments', '(a) Current investments'],
    ['BS.CA.Inventories', '(b) Inventories'],
    ['BS.CA.TradeReceivables', '(c) Trade receivables'],
    ['BS.CA.CashAndBank', '(d) Cash and cash equivalents'],
    ['BS.CA.ShortTermLoansAndAdvances', '(e) Short-term loans and advances'],
    ['BS.CA.OtherCurrentAssets', '(f) Other current assets'],
  ],
} as const;

const BS_FALLBACK: Partial<Record<AccountType, string>> = {
  [T.Equity]: 'BS.EQ.OtherEquity',
  [T.LongTermLiability]: 'BS.NCL.LongTermBorrowings',
  [T.NonCurrentLiability]: 'BS.NCL.OtherLongTermLiabilities',
  [T.OtherLiability]: 'BS.NCL.OtherLongTermLiabilities',
  [T.DeferredTaxLiability]: 'BS.NCL.DeferredTaxLiabilities',
  [T.AccountsPayable]: 'BS.CL.TradePayables',
  [T.CreditCard]: 'BS.CL.ShortTermBorrowings',
  [T.OtherCurrentLiability]: 'BS.CL.OtherCurrentLiabilities',
  [T.OutputTax]: 'BS.CL.OtherCurrentLiabilities',
  [T.TdsPayable]: 'BS.CL.OtherCurrentLiabilities',
  [T.FixedAsset]: 'BS.NCA.PropertyPlantEquipment',
  [T.IntangibleAsset]: 'BS.NCA.IntangibleAssets',
  [T.DeferredTaxAsset]: 'BS.NCA.DeferredTaxAssets',
  [T.NonCurrentAsset]: 'BS.NCA.OtherNonCurrentAssets',
  [T.OtherAsset]: 'BS.NCA.OtherNonCurrentAssets',
  [T.Stock]: 'BS.CA.Inventories',
  [T.AccountsReceivable]: 'BS.CA.TradeReceivables',
  [T.Cash]: 'BS.CA.CashAndBank',
  [T.Bank]: 'BS.CA.CashAndBank',
  [T.OtherCurrentAsset]: 'BS.CA.OtherCurrentAssets',
  [T.InputTax]: 'BS.CA.OtherCurrentAssets',
  [T.PaymentClearing]: 'BS.CA.OtherCurrentAssets',
};

const LIABILITY_SIDE = [
  ...SCHEDULE3_BS.shareholders,
  ...SCHEDULE3_BS.nonCurrentLiabilities,
  ...SCHEDULE3_BS.currentLiabilities,
].map(([c]) => c as string);
const ASSET_SIDE = [...SCHEDULE3_BS.nonCurrentAssets, ...SCHEDULE3_BS.currentAssets].map(
  ([c]) => c as string,
);

/** The Schedule III line a balance sheet account prints on. */
export function bsLineOf(a: AccountInfo): string | null {
  if (a.schedule3 && (LIABILITY_SIDE.includes(a.schedule3) || ASSET_SIDE.includes(a.schedule3)))
    return a.schedule3;
  if (a.systemKey === 'share_capital') return 'BS.EQ.ShareCapital';
  return BS_FALLBACK[a.type] ?? null;
}

function scheduleIIIBalanceSheet(
  accounts: AccountInfo[],
  balances: Balances,
  earnings: Earnings,
  n: number,
  showZero: boolean,
): { rows: StatementRow[]; totalAssets: number[]; totalLiabilitiesAndEquity: number[] } {
  const bs = accounts.filter((a) => bsLineOf(a));
  const group = (lines: ReadonlyArray<readonly [string, string]>, sign: 1 | -1) =>
    lineBlocks(lines, bs, bsLineOf, sign, balances, n, 2, showZero);
  const head = (key: string, label: string, level: number): StatementRow => ({
    key,
    label,
    level,
    style: 'section',
    values: zeros(n),
  });
  const shareholders = group(SCHEDULE3_BS.shareholders, -1);
  // Current year profit belongs to reserves and surplus: shown as its own row under it.
  const reservesIndex = shareholders.rows.findIndex((r) => r.key === 'line:BS.EQ.OtherEquity');
  const earningsRow = currentEarningsRow(earnings, 3);
  earningsRow.label = 'Surplus in the statement of profit and loss (current year)';
  if (reservesIndex >= 0) {
    const line = shareholders.rows[reservesIndex];
    line.values = add(line.values, earnings.current);
    let end = reservesIndex + 1;
    while (end < shareholders.rows.length && shareholders.rows[end].level > line.level) end++;
    shareholders.rows.splice(end, 0, earningsRow);
  } else {
    shareholders.rows.push(
      {
        key: 'line:BS.EQ.OtherEquity',
        label: '(b) Reserves and surplus',
        level: 2,
        style: 'subtotal',
        values: earnings.current,
      },
      earningsRow,
    );
  }
  const funds = add(shareholders.total, earnings.current);
  const ncl = group(SCHEDULE3_BS.nonCurrentLiabilities, -1);
  const cl = group(SCHEDULE3_BS.currentLiabilities, -1);
  const totalLE = add(add(funds, ncl.total), cl.total);
  const nca = group(SCHEDULE3_BS.nonCurrentAssets, 1);
  const ca = group(SCHEDULE3_BS.currentAssets, 1);
  const totalAssets = add(nca.total, ca.total);
  const subtotal = (key: string, label: string, values: number[]): StatementRow => ({
    key,
    label,
    level: 1,
    style: 'subtotal',
    values,
  });
  return {
    rows: [
      head('sec:equity_liabilities', 'I. EQUITY AND LIABILITIES', 0),
      head('sec:shareholders', "(1) Shareholders' funds", 1),
      ...shareholders.rows,
      subtotal('tot:shareholders', "Total shareholders' funds", funds),
      head('sec:ncl', '(2) Non-current liabilities', 1),
      ...ncl.rows,
      subtotal('tot:ncl', 'Total non-current liabilities', ncl.total),
      head('sec:cl', '(3) Current liabilities', 1),
      ...cl.rows,
      subtotal('tot:cl', 'Total current liabilities', cl.total),
      {
        key: 'total_liabilities_equities',
        label: 'TOTAL',
        level: 0,
        style: 'grand_total',
        values: totalLE,
      },
      head('sec:assets', 'II. ASSETS', 0),
      head('sec:nca', '(1) Non-current assets', 1),
      ...nca.rows,
      subtotal('tot:nca', 'Total non-current assets', nca.total),
      head('sec:ca', '(2) Current assets', 1),
      ...ca.rows,
      subtotal('tot:ca', 'Total current assets', ca.total),
      { key: 'total_assets', label: 'TOTAL', level: 0, style: 'grand_total', values: totalAssets },
    ],
    totalAssets,
    totalLiabilitiesAndEquity: totalLE,
  };
}

// ---------------------------------------------------------------- cash flow

/** Accounts under accumulated depreciation (by key or by parent), whose movement is non-cash. */
export function accumulatedDepreciationIds(accounts: AccountInfo[]): Set<string> {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const ids = new Set<string>();
  for (const a of accounts) {
    let cursor: AccountInfo | undefined = a;
    for (let guard = 0; cursor && guard < 20; guard++) {
      if (cursor.systemKey === 'accumulated_depreciation') {
        ids.add(a.id);
        break;
      }
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
  }
  return ids;
}

export type CashFlowLine =
  | 'depreciation'
  | 'deferred_tax'
  | 'receivables'
  | 'inventories'
  | 'other_current_assets'
  | 'payables'
  | 'other_current_liabilities'
  | 'fixed_assets'
  | 'other_non_current_assets'
  | 'borrowings'
  | 'equity'
  | 'cash';

/** Where a balance sheet account's movement goes in the indirect cash flow (null: P&L). */
export function cashFlowLineOf(a: AccountInfo, accumulated: Set<string>): CashFlowLine | null {
  if (accumulated.has(a.id)) return 'depreciation';
  switch (a.type) {
    case T.Cash:
    case T.Bank:
      return 'cash';
    case T.AccountsReceivable:
      return 'receivables';
    case T.Stock:
      return 'inventories';
    case T.OtherCurrentAsset:
    case T.InputTax:
    case T.PaymentClearing:
      return a.schedule3 === 'BS.CA.TradeReceivables' ? 'receivables' : 'other_current_assets';
    case T.AccountsPayable:
      return 'payables';
    case T.CreditCard:
    case T.OtherCurrentLiability:
    case T.OutputTax:
    case T.TdsPayable:
      return 'other_current_liabilities';
    case T.FixedAsset:
    case T.IntangibleAsset:
      return 'fixed_assets';
    case T.OtherAsset:
    case T.NonCurrentAsset:
      return 'other_non_current_assets';
    case T.DeferredTaxAsset:
    case T.DeferredTaxLiability:
      return 'deferred_tax';
    case T.LongTermLiability:
    case T.NonCurrentLiability:
    case T.OtherLiability:
      return 'borrowings';
    case T.Equity:
      return 'equity';
    default:
      return null;
  }
}

const CASH_FLOW_GROUPS: Array<{
  key: string;
  label: string;
  total: string;
  lines: Array<[CashFlowLine, string]>;
}> = [
  {
    key: 'operating',
    label: 'A. Cash flows from operating activities',
    total: 'Net cash from operating activities',
    lines: [
      ['depreciation', 'Add: depreciation and amortisation'],
      ['deferred_tax', 'Deferred tax'],
      ['receivables', '(Increase)/decrease in trade receivables'],
      ['inventories', '(Increase)/decrease in inventories'],
      ['other_current_assets', '(Increase)/decrease in other current assets'],
      ['payables', 'Increase/(decrease) in trade payables'],
      ['other_current_liabilities', 'Increase/(decrease) in other current liabilities and taxes'],
    ],
  },
  {
    key: 'investing',
    label: 'B. Cash flows from investing activities',
    total: 'Net cash from investing activities',
    lines: [
      ['fixed_assets', 'Purchase or sale of fixed and intangible assets'],
      ['other_non_current_assets', 'Other non-current assets'],
    ],
  },
  {
    key: 'financing',
    label: 'C. Cash flows from financing activities',
    total: 'Net cash from financing activities',
    lines: [
      ['borrowings', 'Borrowings taken or repaid'],
      ['equity', 'Share capital and other equity'],
    ],
  },
];

/**
 * Indirect cash flow (AS 3): net profit, adjusted for non-cash items and changes in
 * working capital, then investing and financing. Each balance sheet account's movement
 * in the period lands on exactly one line, so the net change always equals the change
 * in cash and bank. `movements` are debit-positive changes in the period; `openingCash`
 * and `closingCash` are cash and bank balances before and at the end.
 */
export function cashFlow(
  accounts: AccountInfo[],
  movements: Balances,
  netProfit: number[],
  openingCash: number[],
  closingCash: number[],
  n: number,
  showZero: boolean,
): { rows: StatementRow[]; netChange: number[] } {
  const accumulated = accumulatedDepreciationIds(accounts);
  const rows: StatementRow[] = [];
  let net = zeros(n);
  for (const group of CASH_FLOW_GROUPS) {
    rows.push({
      key: `sec:${group.key}`,
      label: group.label,
      level: 0,
      style: 'section',
      values: zeros(n),
    });
    let groupTotal = zeros(n);
    if (group.key === 'operating') {
      rows.push({
        key: 'net_profit',
        label: 'Net profit for the period',
        level: 1,
        style: 'account',
        values: netProfit,
        drill: { kind: 'report', code: 'profit_and_loss', params: {} },
        formula: 'Net profit from the profit and loss for the same dates',
      });
      groupTotal = add(groupTotal, netProfit);
    }
    for (const [line, label] of group.lines) {
      const mine = accounts.filter((a) => cashFlowLineOf(a, accumulated) === line);
      // A rise in an asset uses cash; a rise in a liability or equity brings it: −movement.
      const body = accountRows(
        { key: line, label, accounts: mine, sign: -1 },
        movements,
        n,
        2,
        showZero,
      );
      groupTotal = add(groupTotal, body.total);
      if (!showZero && isZero(body.total) && !body.rows.length) continue;
      rows.push(
        { key: `line:${line}`, label, level: 1, style: 'subtotal', values: body.total },
        ...body.rows,
      );
    }
    rows.push({
      key: `tot:${group.key}`,
      label: group.total,
      level: 0,
      style: 'total',
      values: groupTotal,
    });
    net = add(net, groupTotal);
  }
  rows.push(
    {
      key: 'net_change',
      label: 'Net increase/(decrease) in cash and cash equivalents (A + B + C)',
      level: 0,
      style: 'grand_total',
      values: net,
      formula: 'Operating + investing + financing',
    },
    {
      key: 'opening_cash',
      label: 'Cash and cash equivalents at the beginning',
      level: 0,
      style: 'account',
      values: openingCash,
      formula:
        'Cash and bank accounts the day before the period starts (opening balances included)',
    },
    {
      key: 'closing_cash',
      label: 'Cash and cash equivalents at the end',
      level: 0,
      style: 'total',
      values: closingCash,
      formula: 'Cash and bank accounts on the last day of the period',
    },
  );
  return { rows, netChange: net };
}
