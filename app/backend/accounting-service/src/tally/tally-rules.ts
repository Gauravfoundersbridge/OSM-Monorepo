import { encodeText, children, childText, findAll, parseXml, XmlError, XmlNode } from './xml';

/**
 * TallyPrime in and out (Spec 3 §12 "Tally", §14), pure parts:
 * - reading a masters export (Gateway of Tally › Export › Masters, XML): groups and ledgers
 *   with opening balances, bill-wise details, GSTIN, PAN, state and address;
 * - suggesting where each ledger goes in Books (customer, vendor, an existing account, a new
 *   account of a type, or skip);
 * - writing ledgers and vouchers as Tally XML (Gateway of Tally › Import › Masters, then
 *   Transactions), so a CA who still works in Tally can load Books' entries.
 *
 * Tally signs amounts in XML as debit negative, credit positive; Books keeps debit positive.
 */

export interface TallyBill {
  name: string;
  date: string | null;
  /** Debit positive. */
  openingPaise: number;
  creditDays: number | null;
}

export interface TallyLedger {
  name: string;
  parent: string;
  /** The Tally reserved group it falls under (Sundry Debtors, Bank Accounts…). */
  group: string;
  /** Debit positive. */
  openingPaise: number;
  billwise: boolean;
  bills: TallyBill[];
  gstin: string | null;
  pan: string | null;
  state: string | null;
  address: string[];
  pincode: string | null;
  email: string | null;
  phone: string | null;
}

export interface TallyMasters {
  company: string | null;
  groups: Array<{ name: string; parent: string }>;
  ledgers: TallyLedger[];
  problems: string[];
}

/** Tally's reserved groups and where they sit (sub-group → primary group). */
export const RESERVED_GROUPS: Record<string, string> = {
  'Branch / Divisions': 'Branch / Divisions',
  'Capital Account': 'Capital Account',
  'Current Assets': 'Current Assets',
  'Current Liabilities': 'Current Liabilities',
  'Direct Expenses': 'Direct Expenses',
  'Direct Incomes': 'Direct Incomes',
  'Fixed Assets': 'Fixed Assets',
  'Indirect Expenses': 'Indirect Expenses',
  'Indirect Incomes': 'Indirect Incomes',
  Investments: 'Investments',
  'Loans (Liability)': 'Loans (Liability)',
  'Misc. Expenses (ASSET)': 'Misc. Expenses (ASSET)',
  'Purchase Accounts': 'Purchase Accounts',
  'Sales Accounts': 'Sales Accounts',
  'Suspense A/c': 'Suspense A/c',
  'Bank Accounts': 'Current Assets',
  'Bank OD A/c': 'Loans (Liability)',
  'Cash-in-Hand': 'Current Assets',
  'Deposits (Asset)': 'Current Assets',
  'Duties & Taxes': 'Current Liabilities',
  'Loans & Advances (Asset)': 'Current Assets',
  Provisions: 'Current Liabilities',
  'Reserves & Surplus': 'Capital Account',
  'Secured Loans': 'Loans (Liability)',
  'Stock-in-Hand': 'Current Assets',
  'Sundry Creditors': 'Current Liabilities',
  'Sundry Debtors': 'Current Assets',
  'Unsecured Loans': 'Loans (Liability)',
};

const reservedOf = (name: string): string | null => {
  const hit = Object.keys(RESERVED_GROUPS).find(
    (g) => g.toLowerCase() === name.trim().toLowerCase(),
  );
  return hit ?? null;
};

/** "-11800.00", "11,800.00 Dr", "₹ 500 Cr" → paise, debit positive. */
export function tallyAmount(text: string): number {
  let t = (text ?? '').replace(/[₹,\s]/g, '');
  if (!t) return 0;
  let sign = 1;
  if (/dr$/i.test(t)) {
    t = t.slice(0, -2);
    sign = 1;
  } else if (/cr$/i.test(t)) {
    t = t.slice(0, -2);
    sign = -1;
  } else sign = -1; // signed XML: negative is a debit, so flip
  // Rates like "500.00/Nos" or currency prefixes are not opening balances; read the number.
  const m = /^-?\d+(\.\d+)?/.exec(t);
  if (!m) return 0;
  const value = Math.round(Number(m[0]) * 100);
  return value === 0 ? 0 : sign * value;
}

/** "20250318", "18-Mar-2025", "1-4-2025" → ISO date. */
export function tallyDate(text: string): string | null {
  const t = (text ?? '').trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})-([A-Za-z]{3})[a-z]*-(\d{2,4})$/.exec(t);
  if (m) {
    const month =
      ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(
        m[2].toLowerCase(),
      ) + 1;
    if (!month) return null;
    const year = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${year}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

function nameOf(node: XmlNode): string {
  const attr = node.attrs.NAME?.trim();
  if (attr) return attr;
  const direct = childText(node, 'NAME');
  if (direct) return direct;
  for (const lang of children(node, 'LANGUAGENAME.LIST'))
    for (const list of children(lang, 'NAME.LIST')) {
      const first = childText(list, 'NAME');
      if (first) return first;
    }
  return '';
}

function deepText(node: XmlNode, names: string[]): string {
  for (const name of names) {
    const direct = childText(node, name);
    if (direct) return direct;
  }
  for (const child of node.children)
    if (child.name.endsWith('.LIST')) {
      const inner = deepText(child, names);
      if (inner) return inner;
    }
  return '';
}

/** Reads a TallyPrime masters export. */
export function parseTallyMasters(xml: string): TallyMasters {
  let root: XmlNode;
  try {
    root = parseXml(xml);
  } catch (error) {
    if (error instanceof XmlError)
      return {
        company: null,
        groups: [],
        ledgers: [],
        problems: [`The file is not readable XML: ${error.message}`],
      };
    throw error;
  }
  const problems: string[] = [];
  const company =
    findAll(root, 'SVCURRENTCOMPANY')[0]?.text.trim() ||
    findAll(root, 'COMPANY')[0]?.attrs.NAME ||
    null;
  const groups = findAll(root, 'GROUP')
    .map((g) => ({ name: nameOf(g), parent: childText(g, 'PARENT') }))
    .filter((g) => g.name);
  const parentOf = new Map(groups.map((g) => [g.name.toLowerCase(), g.parent]));
  const resolve = (start: string): string => {
    let name = start;
    for (let depth = 0; depth < 50 && name; depth += 1) {
      const reserved = reservedOf(name);
      if (reserved) return reserved;
      name = parentOf.get(name.toLowerCase()) ?? '';
    }
    return '';
  };
  const ledgerNodes = findAll(root, 'LEDGER');
  if (!ledgerNodes.length)
    problems.push(
      'No ledgers in this file: in Tally use Export › Masters (All Masters), format XML',
    );
  const ledgers: TallyLedger[] = [];
  for (const node of ledgerNodes) {
    const name = nameOf(node);
    if (!name) continue;
    const parent = childText(node, 'PARENT');
    const bills = findAll(node, 'BILLALLOCATIONS.LIST')
      .map((b) => ({
        name: childText(b, 'NAME'),
        date: tallyDate(childText(b, 'BILLDATE')),
        openingPaise: tallyAmount(childText(b, 'OPENINGBALANCE')),
        creditDays: Number(/\d+/.exec(childText(b, 'BILLCREDITPERIOD'))?.[0]) || null,
      }))
      .filter((b) => b.name && b.openingPaise !== 0);
    const gstin = (deepText(node, ['PARTYGSTIN', 'GSTIN']) || '').toUpperCase() || null;
    const address = findAll(node, 'ADDRESS.LIST')
      .flatMap((list) => children(list, 'ADDRESS').map((a) => a.text.trim()))
      .filter(Boolean);
    ledgers.push({
      name,
      parent,
      group: name.toLowerCase() === 'profit & loss a/c' ? 'Profit & Loss A/c' : resolve(parent),
      openingPaise: tallyAmount(childText(node, 'OPENINGBALANCE')),
      billwise: /^yes$/i.test(childText(node, 'ISBILLWISEON')),
      bills,
      gstin: gstin && /^[0-9]{2}[A-Z0-9]{13}$/.test(gstin) ? gstin : null,
      pan: (deepText(node, ['INCOMETAXNUMBER', 'PANNO']) || '').toUpperCase() || null,
      state: deepText(node, ['LEDSTATENAME', 'STATENAME', 'STATE']) || null,
      address,
      pincode: deepText(node, ['PINCODE']) || null,
      email: deepText(node, ['EMAIL']) || null,
      phone: deepText(node, ['LEDGERMOBILE', 'LEDGERPHONE']) || null,
    });
  }
  const unknown = ledgers.filter((l) => !l.group);
  if (unknown.length)
    problems.push(
      `${unknown.length} ledger${unknown.length === 1 ? '' : 's'} under groups not in the file (${unknown
        .slice(0, 3)
        .map((l) => l.name)
        .join(', ')}): export the groups too, or choose where they go`,
    );
  return { company, groups, ledgers, problems };
}

export type Suggestion =
  | { action: 'customer' | 'vendor'; contactId?: string }
  | { action: 'map'; accountKey?: string; accountId?: string }
  | { action: 'create'; accountType: string; parentKey?: string }
  | { action: 'skip' };

/** Where a Tally ledger goes in Books, from its group and name. */
export function suggest(ledger: Pick<TallyLedger, 'name' | 'group'>): Suggestion {
  const n = ledger.name.toLowerCase();
  switch (ledger.group) {
    case 'Profit & Loss A/c':
    case 'Reserves & Surplus':
      return { action: 'map', accountKey: 'retained_earnings' };
    case 'Sundry Debtors':
      return { action: 'customer' };
    case 'Sundry Creditors':
      return { action: 'vendor' };
    case 'Bank Accounts':
    case 'Bank OD A/c':
      return { action: 'create', accountType: 'bank', parentKey: 'bank' };
    case 'Cash-in-Hand':
      return n === 'cash'
        ? { action: 'map', accountKey: 'cash' }
        : { action: 'create', accountType: 'cash', parentKey: 'cash' };
    case 'Duties & Taxes': {
      const input = /input|itc|credit/.test(n);
      for (const head of ['cgst', 'sgst', 'igst', 'cess'] as const)
        if (n.includes(head) || (head === 'sgst' && n.includes('utgst')))
          return { action: 'map', accountKey: `${input ? 'input' : 'output'}_gst.${head}` };
      if (/tds/.test(n)) return { action: 'map', accountKey: 'tds_payable' };
      if (/tcs/.test(n)) return { action: 'map', accountKey: 'tcs_payable' };
      if (/gst/.test(n)) return { action: 'map', accountKey: input ? 'input_gst' : 'output_gst' };
      return { action: 'create', accountType: 'other_current_liability' };
    }
    case 'Capital Account':
      return /capital/.test(n)
        ? { action: 'map', accountKey: 'share_capital' }
        : { action: 'create', accountType: 'equity' };
    case 'Stock-in-Hand':
      return { action: 'map', accountKey: 'inventory' };
    case 'Sales Accounts':
      return { action: 'map', accountKey: 'sales_revenue' };
    case 'Purchase Accounts':
      return { action: 'map', accountKey: 'cogs' };
    case 'Suspense A/c':
      return { action: 'map', accountKey: 'opening_balance_offset' };
    case 'Fixed Assets':
      return { action: 'create', accountType: 'fixed_asset', parentKey: 'fixed_assets' };
    case 'Investments':
      return { action: 'create', accountType: 'other_asset' };
    case 'Current Assets':
    case 'Loans & Advances (Asset)':
    case 'Deposits (Asset)':
    case 'Misc. Expenses (ASSET)':
    case 'Branch / Divisions':
      return { action: 'create', accountType: 'other_current_asset' };
    case 'Current Liabilities':
    case 'Provisions':
      return { action: 'create', accountType: 'other_current_liability' };
    case 'Loans (Liability)':
    case 'Secured Loans':
    case 'Unsecured Loans':
      return { action: 'create', accountType: 'long_term_liability' };
    case 'Direct Expenses':
      return { action: 'create', accountType: 'cost_of_goods_sold' };
    case 'Indirect Expenses':
      return { action: 'create', accountType: 'expense' };
    case 'Direct Incomes':
      return { action: 'create', accountType: 'income' };
    case 'Indirect Incomes':
      return { action: 'create', accountType: 'other_income' };
    default:
      return { action: 'create', accountType: 'other_current_asset' };
  }
}

/** First code free for a new account of a type: types own a block of the D2C chart. */
export const CODE_BLOCKS: Record<string, number> = {
  bank: 1101,
  cash: 1151,
  other_current_asset: 1430,
  fixed_asset: 1530,
  other_asset: 1600,
  other_current_liability: 2170,
  long_term_liability: 2910,
  equity: 3010,
  income: 4050,
  other_income: 4510,
  cost_of_goods_sold: 5310,
  expense: 6910,
  other_expense: 6950,
};

export function nextCode(type: string, taken: Set<string>): string {
  let code = CODE_BLOCKS[type] ?? 9000;
  while (taken.has(String(code))) code += 1;
  return String(code);
}

/** Opening lines of a contact ledger: bill by bill, the rest as one sum. */
export function partyOpening(ledger: TallyLedger): Array<{
  docNo: string | null;
  docDate: string | null;
  netPaise: number;
  creditDays: number | null;
}> {
  const lines: Array<{
    docNo: string | null;
    docDate: string | null;
    netPaise: number;
    creditDays: number | null;
  }> = ledger.bills.map((b) => ({
    docNo: b.name,
    docDate: b.date,
    netPaise: b.openingPaise,
    creditDays: b.creditDays,
  }));
  const rest = ledger.openingPaise - lines.reduce((t, l) => t + l.netPaise, 0);
  if (rest !== 0) lines.push({ docNo: null, docDate: null, netPaise: rest, creditDays: null });
  return lines;
}

// ---------------- export ----------------

/** The Tally group a Books account type belongs under. */
export function tallyGroupOf(accountType: string): string {
  switch (accountType) {
    case 'bank':
      return 'Bank Accounts';
    case 'cash':
      return 'Cash-in-Hand';
    case 'accounts_receivable':
      return 'Sundry Debtors';
    case 'accounts_payable':
      return 'Sundry Creditors';
    case 'stock':
      return 'Stock-in-Hand';
    case 'fixed_asset':
      return 'Fixed Assets';
    case 'other_asset':
      return 'Investments';
    case 'input_tax':
    case 'output_tax':
    case 'tds_payable':
      return 'Duties & Taxes';
    case 'credit_card':
    case 'other_current_liability':
      return 'Current Liabilities';
    case 'long_term_liability':
      return 'Loans (Liability)';
    case 'equity':
      return 'Capital Account';
    case 'income':
      return 'Sales Accounts';
    case 'other_income':
      return 'Indirect Incomes';
    case 'cost_of_goods_sold':
      return 'Direct Expenses';
    case 'expense':
    case 'other_expense':
      return 'Indirect Expenses';
    default:
      return 'Current Assets';
  }
}

export interface ExportLedger {
  name: string;
  group: string;
}

export interface ExportVoucher {
  date: string;
  type: string;
  number: string;
  narration: string;
  /** Debit positive. */
  entries: Array<{ ledger: string; netPaise: number }>;
}

/** Voucher type for a Books journal. */
export function voucherTypeOf(journalType: string, sourceKind: string): string {
  if (sourceKind === 'credit_note') return 'Credit Note';
  if (sourceKind === 'vendor_credit') return 'Debit Note';
  switch (journalType) {
    case 'sales':
      return 'Sales';
    case 'purchase':
      return 'Purchase';
    case 'receipt':
      return 'Receipt';
    case 'payment':
      return 'Payment';
    case 'contra':
      return 'Contra';
    default:
      return 'Journal';
  }
}

function envelope(report: string, body: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    ' <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>',
    ' <BODY>',
    '  <IMPORTDATA>',
    `   <REQUESTDESC><REPORTNAME>${report}</REPORTNAME></REQUESTDESC>`,
    '   <REQUESTDATA>',
    body,
    '   </REQUESTDATA>',
    '  </IMPORTDATA>',
    ' </BODY>',
    '</ENVELOPE>',
    '',
  ].join('\r\n');
}

function amount(paise: number): string {
  const abs = Math.abs(paise);
  return `${paise < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Ledger masters, to import before the vouchers (Import › Masters). */
export function ledgersXml(ledgers: ExportLedger[]): string {
  const body = ledgers
    .map((l) =>
      [
        '    <TALLYMESSAGE xmlns:UDF="TallyUDF">',
        `     <LEDGER NAME="${encodeText(l.name)}" ACTION="Create">`,
        `      <NAME.LIST><NAME>${encodeText(l.name)}</NAME></NAME.LIST>`,
        `      <PARENT>${encodeText(l.group)}</PARENT>`,
        '      <ISBILLWISEON>No</ISBILLWISEON>',
        '     </LEDGER>',
        '    </TALLYMESSAGE>',
      ].join('\r\n'),
    )
    .join('\r\n');
  return envelope('All Masters', body);
}

/** Vouchers (Import › Transactions). Tally: debit negative with ISDEEMEDPOSITIVE Yes. */
export function vouchersXml(vouchers: ExportVoucher[]): string {
  const body = vouchers
    .map((v) =>
      [
        '    <TALLYMESSAGE xmlns:UDF="TallyUDF">',
        `     <VOUCHER VCHTYPE="${encodeText(v.type)}" ACTION="Create" OBJVIEW="Accounting Voucher View">`,
        `      <DATE>${v.date.replace(/-/g, '')}</DATE>`,
        `      <EFFECTIVEDATE>${v.date.replace(/-/g, '')}</EFFECTIVEDATE>`,
        `      <VOUCHERTYPENAME>${encodeText(v.type)}</VOUCHERTYPENAME>`,
        `      <VOUCHERNUMBER>${encodeText(v.number)}</VOUCHERNUMBER>`,
        `      <NARRATION>${encodeText(v.narration)}</NARRATION>`,
        '      <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>',
        ...v.entries.map((e) =>
          [
            '      <ALLLEDGERENTRIES.LIST>',
            `       <LEDGERNAME>${encodeText(e.ledger)}</LEDGERNAME>`,
            `       <ISDEEMEDPOSITIVE>${e.netPaise > 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>`,
            `       <AMOUNT>${amount(-e.netPaise)}</AMOUNT>`,
            '      </ALLLEDGERENTRIES.LIST>',
          ].join('\r\n'),
        ),
        '     </VOUCHER>',
        '    </TALLYMESSAGE>',
      ].join('\r\n'),
    )
    .join('\r\n');
  return envelope('Vouchers', body);
}
