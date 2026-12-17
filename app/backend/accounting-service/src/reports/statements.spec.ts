import { AccountType as T } from '../ledger/entities/ledger.enums';
import { ageItems, bucketsFor, summarise } from './ageing';
import {
  AccountInfo,
  balanceSheet,
  Balances,
  bsLineOf,
  cashFlow,
  plLineOf,
  profitAndLoss,
  StatementRow,
} from './statements';

const acct = (
  id: string,
  code: string,
  type: T,
  extra: Partial<AccountInfo> = {},
): AccountInfo => ({
  id,
  code,
  name: extra.name ?? id,
  type,
  parentId: null,
  schedule3: null,
  systemKey: null,
  ...extra,
});

const ACCOUNTS: AccountInfo[] = [
  acct('bank', '1110', T.Bank),
  acct('ar', '1200', T.AccountsReceivable, { schedule3: 'BS.CA.TradeReceivables' }),
  acct('amazon', '1211', T.OtherCurrentAsset, { schedule3: 'BS.CA.TradeReceivables' }),
  acct('stock', '1400', T.Stock),
  acct('fixed', '1500', T.FixedAsset, { schedule3: 'BS.NCA.PropertyPlantEquipment' }),
  acct('acc_dep', '1590', T.FixedAsset, {
    systemKey: 'accumulated_depreciation',
    schedule3: 'BS.NCA.PropertyPlantEquipment',
  }),
  acct('ap', '2100', T.AccountsPayable),
  acct('gst', '2200', T.OutputTax),
  acct('loan', '2500', T.LongTermLiability),
  acct('capital', '3000', T.Equity, { systemKey: 'share_capital' }),
  acct('retained', '3100', T.Equity, { systemKey: 'retained_earnings' }),
  acct('sales', '4100', T.Income, { schedule3: 'PL.RevenueFromOperations' }),
  acct('sales_web', '4110', T.Income, { parentId: 'sales', schedule3: 'PL.RevenueFromOperations' }),
  acct('interest', '4900', T.OtherIncome),
  acct('cogs', '5000', T.CostOfGoodsSold, { schedule3: 'PL.CostOfMaterialsConsumed' }),
  acct('rent', '6100', T.Expense, { schedule3: 'PL.OtherExpenses' }),
  acct('salary', '6200', T.Expense, { schedule3: 'PL.EmployeeBenefits' }),
  acct('depreciation', '6900', T.Expense, { schedule3: 'PL.DepreciationAndAmortisation' }),
  acct('fx', '7100', T.OtherExpense),
];

const bal = (entries: Record<string, number | number[]>): Balances =>
  new Map(Object.entries(entries).map(([k, v]) => [k, Array.isArray(v) ? v : [v]]));
const value = (rows: StatementRow[], key: string) => rows.find((r) => r.key === key)?.values;

describe('profit and loss', () => {
  // Debit-positive: income is negative (credit), expenses positive.
  const pl = bal({
    sales: -100_000,
    sales_web: -400_000,
    interest: -5_000,
    cogs: 200_000,
    rent: 50_000,
    salary: 80_000,
    depreciation: 10_000,
    fx: 2_000,
  });

  it('lays out the Zoho format with gross, operating and net profit', () => {
    const { rows, netProfit } = profitAndLoss(ACCOUNTS, pl, 1, 'standard', false);
    expect(value(rows, 'tot:income')).toEqual([500_000]);
    expect(value(rows, 'gross_profit')).toEqual([300_000]);
    expect(value(rows, 'operating_profit')).toEqual([160_000]);
    expect(netProfit).toEqual([163_000]);
    // Sub-account under its parent, with a "Total for" row.
    const labels = rows.map((r) => `${r.level}:${r.label}`);
    expect(labels).toContain('1:sales');
    expect(labels).toContain('2:sales_web');
    expect(value(rows, 'sub:sales')).toEqual([500_000]);
    expect(rows.find((r) => r.key === 'acct:sales')?.drill).toEqual({
      kind: 'ledger',
      accountId: 'sales',
    });
    // Zero accounts are left out unless asked.
    expect(rows.find((r) => r.key === 'acct:bank')).toBeUndefined();
  });

  it('gives the same profit in Schedule III format, by line', () => {
    const { rows, netProfit } = profitAndLoss(ACCOUNTS, pl, 1, 'schedule3', false);
    expect(netProfit).toEqual([163_000]);
    expect(value(rows, 'line:PL.RevenueFromOperations')).toEqual([500_000]);
    expect(value(rows, 'line:PL.OtherIncome')).toEqual([5_000]);
    expect(value(rows, 'line:PL.OtherExpenses')).toEqual([52_000]);
    expect(value(rows, 'total_expenses')).toEqual([342_000]);
    expect(plLineOf(acct('x', '1', T.Expense, { schedule3: 'nonsense' }))).toBe('PL.OtherExpenses');
  });

  it('handles several columns', () => {
    const two = bal({ sales: [-100, -50], cogs: [40, 10] });
    expect(profitAndLoss(ACCOUNTS, two, 2, 'standard', false).netProfit).toEqual([60, 40]);
  });
});

describe('balance sheet', () => {
  // As of a date: balance sheet accounts (debit-positive). Earnings come apart.
  const bs = bal({
    bank: 300_000,
    ar: 120_000,
    amazon: 40_000,
    stock: 90_000,
    fixed: 100_000,
    acc_dep: -10_000,
    ap: -60_000,
    gst: -18_000,
    loan: -150_000,
    capital: -200_000,
  });
  // Assets 640,000; liabilities 228,000; capital 200,000 → earnings 212,000.
  const earnings = { prior: [50_000], current: [162_000] };

  it('balances with earlier years in retained earnings and this year as current earnings', () => {
    const r = balanceSheet(ACCOUNTS, bs, earnings, 1, 'standard', false);
    expect(r.totalAssets).toEqual([640_000]);
    expect(r.totalLiabilitiesAndEquity).toEqual([640_000]);
    expect(value(r.rows, 'acct:retained')).toEqual([50_000]);
    expect(value(r.rows, 'current_year_earnings')).toEqual([162_000]);
    expect(value(r.rows, 'tot:current_assets')).toEqual([550_000]);
  });

  it('balances in Schedule III format too', () => {
    const r = balanceSheet(ACCOUNTS, bs, earnings, 1, 'schedule3', false);
    expect(r.totalAssets).toEqual([640_000]);
    expect(r.totalLiabilitiesAndEquity).toEqual([640_000]);
    expect(value(r.rows, 'line:BS.EQ.ShareCapital')).toEqual([200_000]);
    expect(value(r.rows, 'line:BS.EQ.OtherEquity')).toEqual([212_000]);
    expect(value(r.rows, 'line:BS.CA.TradeReceivables')).toEqual([160_000]);
    expect(value(r.rows, 'line:BS.NCA.PropertyPlantEquipment')).toEqual([90_000]);
    expect(bsLineOf(acct('cc', '1', T.CreditCard))).toBe('BS.CL.ShortTermBorrowings');
  });

  it('adds a retained earnings row when the chart has no equity account for it', () => {
    const noRetained = ACCOUNTS.filter((a) => a.type !== T.Equity);
    const r = balanceSheet(
      noRetained,
      bal({ bank: 1_000 }),
      { prior: [400], current: [600] },
      1,
      'standard',
      false,
    );
    expect(value(r.rows, 'acct:retained_earnings')).toEqual([400]);
    expect(r.totalLiabilitiesAndEquity).toEqual([1_000]);
  });
});

describe('cash flow', () => {
  it('explains the change in cash and bank, line by line', () => {
    // A month: profit 163,000 (with 10,000 depreciation); receivables up 60,000; stock
    // down 20,000; payables up 15,000; bought equipment 40,000; repaid loan 30,000.
    const movements = bal({
      bank: 78_000,
      ar: 45_000,
      amazon: 15_000,
      stock: -20_000,
      ap: -15_000,
      acc_dep: -10_000,
      fixed: 40_000,
      loan: 30_000,
    });
    const r = cashFlow(ACCOUNTS, movements, [163_000], [222_000], [300_000], 1, false);
    expect(value(r.rows, 'line:depreciation')).toEqual([10_000]);
    expect(value(r.rows, 'line:receivables')).toEqual([-60_000]);
    expect(value(r.rows, 'line:inventories')).toEqual([20_000]);
    expect(value(r.rows, 'line:payables')).toEqual([15_000]);
    expect(value(r.rows, 'tot:operating')).toEqual([148_000]);
    expect(value(r.rows, 'tot:investing')).toEqual([-40_000]);
    expect(value(r.rows, 'tot:financing')).toEqual([-30_000]);
    expect(r.netChange).toEqual([78_000]);
  });
});

describe('ageing', () => {
  const item = (party: string, date: string, due: string | null, amount: number) => ({
    partyId: party,
    partyName: party,
    documentKind: 'invoice',
    documentId: `${party}-${date}`,
    documentNo: null,
    documentDate: date,
    dueDate: due,
    amountPaise: amount,
  });

  it('buckets by due date with a not-yet-due column', () => {
    const aged = ageItems(
      [
        item('acme', '2026-11-20', '2026-12-20', 100),
        item('acme', '2026-10-01', '2026-10-31', 200),
        item('zen', '2026-05-01', '2026-05-31', 300),
        item('zen', '2026-12-01', null, -50),
      ],
      '2026-12-17',
      'due_date',
    );
    expect(aged.map((a) => a.bucket)).toEqual(['current', 'd31_60', 'd180', 'd0_30']);
    const s = summarise(aged, 'due_date');
    expect(s.totalPaise).toBe(550);
    expect(s.totals).toMatchObject({ current: 100, d0_30: -50, d31_60: 200, d180: 300 });
    expect(s.parties.map((p) => [p.partyName, p.totalPaise])).toEqual([
      ['acme', 300],
      ['zen', 250],
    ]);
  });

  it('buckets by invoice date from day 0', () => {
    expect(bucketsFor('invoice_date')[0]).toMatchObject({ key: 'd0_30', min: 0 });
    const aged = ageItems(
      [item('acme', '2026-12-17', '2027-01-16', 10)],
      '2026-12-17',
      'invoice_date',
    );
    expect(aged[0]).toMatchObject({ days: 0, bucket: 'd0_30' });
  });
});
