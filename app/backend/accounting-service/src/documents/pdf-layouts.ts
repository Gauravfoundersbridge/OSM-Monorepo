import { GST_STATES } from '../tax/gstin';
import { rupeesInWords } from './amount-in-words';

/**
 * pdfmake layouts for Books documents (B3e). Pure: a printable model in, a document
 * definition out. A tax invoice carries the particulars of CGST Rule 46 (supplier and
 * recipient name, address, GSTIN, serial number and date, HSN, description, quantity, unit,
 * value, taxable value, rate and tax per head, place of supply with state, reverse charge,
 * signature).
 */

export interface PrintAddress {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  stateCode?: string | null;
  pincode?: string | null;
  country?: string | null;
}

export interface PrintParty {
  name: string;
  legalName?: string | null;
  gstin?: string | null;
  pan?: string | null;
  address?: PrintAddress | null;
  stateCode?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface PrintLine {
  no: number;
  description: string;
  hsnSac: string | null;
  quantity: number;
  unit: string | null;
  ratePaise: number;
  discountPaise: number;
  taxablePaise: number;
  rateBp: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  amountPaise: number;
}

export interface PrintTotals {
  subtotalPaise: number;
  discountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  cessPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  /** Extra rows under the total, e.g. Payments made, Balance due. */
  after?: Array<[string, number]>;
}

export interface PrintDocument {
  /** TAX INVOICE, CREDIT NOTE, ESTIMATE, SALES ORDER, DELIVERY CHALLAN. */
  title: string;
  number: string;
  date: string;
  /** Right-hand header facts: due date, terms, reference, original invoice… */
  facts: Array<[string, string]>;
  seller: PrintParty;
  buyer: PrintParty;
  shipTo?: PrintAddress | null;
  placeOfSupply: string;
  reverseCharge: boolean;
  lines: PrintLine[];
  totals: PrintTotals;
  notes?: string | null;
  terms?: string | null;
  /** Small print above the signature (e.g. why a challan has no sale). */
  footnote?: string | null;
  /** Draft or void watermark. */
  watermark?: string | null;
  /** E-invoice details printed under the header (B6). */
  einvoice?: {
    irn: string;
    ackNo: string;
    ackDate: string;
    signedQr: string | null;
    test: boolean;
  } | null;
}

const money = (paise: number) =>
  (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupee = (paise: number) => `₹${money(paise)}`;
const percent = (bp: number) =>
  `${(bp / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;

export function formatDateIn(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return `${d} ${months[Number(m) - 1]} ${y}`;
}

export function stateLabel(code: string | null | undefined): string {
  if (!code) return '';
  const name = GST_STATES[code];
  return name ? `${name} (${code})` : code;
}

function addressLines(address: PrintAddress | null | undefined, stateCode?: string | null) {
  if (!address && !stateCode) return [];
  const cityLine = [address?.city, address?.pincode].filter(Boolean).join(' ');
  const state = stateLabel(address?.stateCode ?? stateCode);
  return [address?.line1, address?.line2, cityLine, state, address?.country]
    .filter((x): x is string => !!x && x.trim() !== '')
    .map((text) => ({ text }));
}

function partyBlock(heading: string, party: PrintParty) {
  return [
    { text: heading, style: 'label' },
    { text: party.name, bold: true },
    ...(party.legalName && party.legalName !== party.name ? [{ text: party.legalName }] : []),
    ...addressLines(party.address, party.stateCode),
    ...(party.gstin ? [{ text: `GSTIN: ${party.gstin}` }] : []),
    ...(party.pan && !party.gstin ? [{ text: `PAN: ${party.pan}` }] : []),
    ...(party.email ? [{ text: party.email }] : []),
    ...(party.phone ? [{ text: party.phone }] : []),
  ];
}

/** Invoice, credit note, estimate, sales order or delivery challan. */
/** IRN, acknowledgement and the signed QR (CGST rule 48(4)); a TEST IRN says so in red. */
function einvoiceBlock(e: NonNullable<PrintDocument['einvoice']>): Record<string, unknown> {
  return {
    columns: [
      {
        width: '*',
        stack: [
          ...(e.test
            ? [
                {
                  text: 'TEST IRN — NOT VALID, DO NOT SEND',
                  bold: true,
                  color: '#b42318',
                  margin: [0, 0, 0, 2],
                },
              ]
            : []),
          { text: 'IRN', style: 'label' },
          { text: e.irn, style: 'small' },
          {
            text: `Ack No: ${e.ackNo}    Ack Date: ${e.ackDate}`,
            style: 'small',
            margin: [0, 2, 0, 0],
          },
        ],
      },
      ...(e.signedQr ? [{ width: 84, qr: e.signedQr, fit: 84, alignment: 'right' }] : []),
    ],
    margin: [0, 6, 0, 0],
  };
}

export function documentPdf(doc: PrintDocument): Record<string, unknown> {
  const intra = doc.totals.cgstPaise > 0 || doc.totals.sgstPaise > 0;
  const hasCess = doc.lines.some((l) => l.cessPaise > 0);
  const taxHeads = intra ? ['CGST', 'SGST'] : ['IGST'];
  const header = [
    { text: '#', style: 'th' },
    { text: 'Item and description', style: 'th' },
    { text: 'HSN/SAC', style: 'th' },
    { text: 'Qty', style: 'th', alignment: 'right' },
    { text: 'Rate', style: 'th', alignment: 'right' },
    { text: 'Taxable', style: 'th', alignment: 'right' },
    { text: 'GST %', style: 'th', alignment: 'right' },
    ...taxHeads.map((h) => ({ text: h, style: 'th', alignment: 'right' })),
    ...(hasCess ? [{ text: 'Cess', style: 'th', alignment: 'right' }] : []),
    { text: 'Amount', style: 'th', alignment: 'right' },
  ];
  const body = doc.lines.map((l) => [
    String(l.no),
    {
      stack: [
        l.description,
        ...(l.discountPaise
          ? [{ text: `Discount ${money(l.discountPaise)}`, style: 'small' }]
          : []),
      ],
    },
    l.hsnSac ?? '',
    { text: `${l.quantity}${l.unit ? ` ${l.unit}` : ''}`, alignment: 'right' },
    { text: money(l.ratePaise), alignment: 'right' },
    { text: money(l.taxablePaise), alignment: 'right' },
    { text: percent(l.rateBp), alignment: 'right' },
    ...(intra
      ? [
          { text: money(l.cgstPaise), alignment: 'right' },
          { text: money(l.sgstPaise), alignment: 'right' },
        ]
      : [{ text: money(l.igstPaise), alignment: 'right' }]),
    ...(hasCess ? [{ text: money(l.cessPaise), alignment: 'right' }] : []),
    { text: money(l.amountPaise), alignment: 'right' },
  ]);
  const widths = [
    14,
    '*',
    46,
    40,
    52,
    56,
    30,
    ...taxHeads.map(() => 46),
    ...(hasCess ? [40] : []),
    60,
  ];

  const t = doc.totals;
  const totalRows: Array<[string, string, boolean?]> = [
    ['Sub total', money(t.subtotalPaise)],
    ...(t.discountPaise
      ? ([['Discount', `-${money(t.discountPaise)}`]] as Array<[string, string]>)
      : []),
    ['Taxable value', money(t.taxablePaise)],
    ...(t.cgstPaise ? ([['CGST', money(t.cgstPaise)]] as Array<[string, string]>) : []),
    ...(t.sgstPaise ? ([['SGST', money(t.sgstPaise)]] as Array<[string, string]>) : []),
    ...(t.igstPaise ? ([['IGST', money(t.igstPaise)]] as Array<[string, string]>) : []),
    ...(t.cessPaise ? ([['Cess', money(t.cessPaise)]] as Array<[string, string]>) : []),
    ...(t.roundOffPaise
      ? ([['Round off', money(t.roundOffPaise)]] as Array<[string, string]>)
      : []),
    ['Total', rupee(t.totalPaise), true],
    ...(t.after ?? []).map(
      ([label, value]) =>
        [label, rupee(value), label === 'Balance due'] as [string, string, boolean],
    ),
  ];

  return {
    pageSize: 'A4',
    pageMargins: [36, 36, 36, 48],
    info: { title: `${doc.title} ${doc.number}` },
    ...(doc.watermark ? { watermark: { text: doc.watermark, opacity: 0.08, bold: true } } : {}),
    footer: (page: number, pages: number) => ({
      text: `${doc.number} · page ${page} of ${pages}`,
      alignment: 'center',
      style: 'small',
      margin: [0, 16, 0, 0],
    }),
    content: [
      {
        columns: [
          { width: '*', stack: partyBlock('', doc.seller) },
          {
            width: 200,
            stack: [
              { text: doc.title, style: 'title', alignment: 'right' },
              { text: `# ${doc.number}`, alignment: 'right', bold: true },
              { text: `Date: ${formatDateIn(doc.date)}`, alignment: 'right' },
              ...doc.facts.map(([k, v]) => ({ text: `${k}: ${v}`, alignment: 'right' })),
            ],
          },
        ],
      },
      ...(doc.einvoice ? [einvoiceBlock(doc.einvoice)] : []),
      {
        canvas: [{ type: 'line', x1: 0, y1: 6, x2: 523, y2: 6, lineWidth: 0.5 }],
        margin: [0, 0, 0, 8],
      },
      {
        columns: [
          { width: '*', stack: partyBlock('Bill to', doc.buyer) },
          doc.shipTo
            ? {
                width: '*',
                stack: [{ text: 'Ship to', style: 'label' }, ...addressLines(doc.shipTo)],
              }
            : { width: '*', text: '' },
          {
            width: 170,
            stack: [
              { text: 'Place of supply', style: 'label' },
              { text: doc.placeOfSupply },
              { text: 'Reverse charge', style: 'label', margin: [0, 4, 0, 0] },
              { text: doc.reverseCharge ? 'Yes' : 'No' },
            ],
          },
        ],
        margin: [0, 0, 0, 10],
      },
      {
        table: { headerRows: 1, widths, body: [header, ...body] },
        layout: 'lightHorizontalLines',
      },
      {
        columns: [
          {
            width: '*',
            stack: [
              { text: 'Total in words', style: 'label', margin: [0, 10, 0, 0] },
              { text: rupeesInWords(t.totalPaise), italics: true },
              ...(doc.notes
                ? [{ text: 'Notes', style: 'label', margin: [0, 8, 0, 0] }, { text: doc.notes }]
                : []),
              ...(doc.terms
                ? [
                    { text: 'Terms and conditions', style: 'label', margin: [0, 8, 0, 0] },
                    { text: doc.terms, style: 'small' },
                  ]
                : []),
            ],
          },
          {
            width: 200,
            margin: [0, 10, 0, 0],
            table: {
              widths: ['*', 'auto'],
              body: totalRows.map(([label, value, strong]) => [
                { text: label, bold: !!strong },
                { text: value, alignment: 'right', bold: !!strong },
              ]),
            },
            layout: 'noBorders',
          },
        ],
      },
      ...(doc.footnote ? [{ text: doc.footnote, style: 'small', margin: [0, 14, 0, 0] }] : []),
      {
        stack: [
          {
            text: `For ${doc.seller.legalName ?? doc.seller.name}`,
            alignment: 'right',
            margin: [0, 30, 0, 26],
          },
          { text: 'Authorised Signatory', alignment: 'right' },
        ],
        unbreakable: true,
      },
    ],
    styles: {
      title: { fontSize: 16, bold: true },
      label: { fontSize: 7.5, color: '#666666', bold: true },
      th: { bold: true, fontSize: 8, color: '#333333' },
      small: { fontSize: 7.5, color: '#555555' },
    },
  };
}

/** Payment receipt. */
export function receiptPdf(r: {
  seller: PrintParty;
  buyer: PrintParty;
  number: string;
  date: string;
  mode: string;
  reference: string | null;
  amountPaise: number;
  tdsPaise: number;
  bankChargesPaise: number;
  applied: Array<{ invoiceNo: string; invoiceDate: string; amountPaise: number }>;
  unusedPaise: number;
  watermark?: string | null;
}): Record<string, unknown> {
  return {
    pageSize: 'A4',
    pageMargins: [36, 36, 36, 48],
    info: { title: `Payment receipt ${r.number}` },
    ...(r.watermark ? { watermark: { text: r.watermark, opacity: 0.08, bold: true } } : {}),
    content: [
      {
        columns: [
          { width: '*', stack: partyBlock('', r.seller) },
          {
            width: 200,
            stack: [
              { text: 'PAYMENT RECEIPT', style: 'title', alignment: 'right' },
              { text: `# ${r.number}`, alignment: 'right', bold: true },
              { text: `Date: ${formatDateIn(r.date)}`, alignment: 'right' },
            ],
          },
        ],
      },
      {
        canvas: [{ type: 'line', x1: 0, y1: 6, x2: 523, y2: 6, lineWidth: 0.5 }],
        margin: [0, 0, 0, 8],
      },
      { stack: partyBlock('Received from', r.buyer), margin: [0, 0, 0, 10] },
      {
        table: {
          widths: ['*', 'auto'],
          body: [
            ['Amount received', { text: rupee(r.amountPaise), alignment: 'right', bold: true }],
            ['In words', { text: rupeesInWords(r.amountPaise), italics: true }],
            ['Payment mode', r.mode],
            ['Reference', r.reference ?? '—'],
            ...(r.tdsPaise
              ? [['TDS deducted by you', { text: rupee(r.tdsPaise), alignment: 'right' }]]
              : []),
          ],
        },
        layout: 'lightHorizontalLines',
      },
      { text: 'Payment for', style: 'label', margin: [0, 12, 0, 4] },
      r.applied.length
        ? {
            table: {
              headerRows: 1,
              widths: ['*', 'auto', 'auto'],
              body: [
                [
                  { text: 'Invoice', style: 'th' },
                  { text: 'Invoice date', style: 'th' },
                  { text: 'Amount', style: 'th', alignment: 'right' },
                ],
                ...r.applied.map((a) => [
                  a.invoiceNo,
                  formatDateIn(a.invoiceDate),
                  { text: money(a.amountPaise), alignment: 'right' },
                ]),
              ],
            },
            layout: 'lightHorizontalLines',
          }
        : { text: 'Advance (not yet set against an invoice)' },
      ...(r.unusedPaise
        ? [{ text: `Held as advance: ${rupee(r.unusedPaise)}`, margin: [0, 8, 0, 0] }]
        : []),
      {
        stack: [
          {
            text: `For ${r.seller.legalName ?? r.seller.name}`,
            alignment: 'right',
            margin: [0, 30, 0, 26],
          },
          { text: 'Authorised Signatory', alignment: 'right' },
        ],
      },
    ],
    styles: {
      title: { fontSize: 16, bold: true },
      label: { fontSize: 7.5, color: '#666666', bold: true },
      th: { bold: true, fontSize: 8, color: '#333333' },
    },
  };
}

export interface StatementPrint {
  seller: PrintParty;
  buyer: PrintParty;
  from: string;
  to: string;
  openingPaise: number;
  rows: Array<{
    date: string;
    type: string;
    number: string;
    detail: string;
    debitPaise: number;
    creditPaise: number;
    balancePaise: number;
  }>;
  closingPaise: number;
  invoicedPaise: number;
  receivedPaise: number;
  ageing: Array<[string, number]>;
}

/** Customer statement of account. */
export function statementPdf(s: StatementPrint): Record<string, unknown> {
  return {
    pageSize: 'A4',
    pageMargins: [36, 36, 36, 48],
    info: { title: `Statement ${s.buyer.name} ${s.from} to ${s.to}` },
    footer: (page: number, pages: number) => ({
      text: `Statement of account · page ${page} of ${pages}`,
      alignment: 'center',
      style: 'small',
      margin: [0, 16, 0, 0],
    }),
    content: [
      {
        columns: [
          { width: '*', stack: partyBlock('', s.seller) },
          {
            width: 220,
            stack: [
              { text: 'STATEMENT OF ACCOUNT', style: 'title', alignment: 'right' },
              { text: `${formatDateIn(s.from)} to ${formatDateIn(s.to)}`, alignment: 'right' },
            ],
          },
        ],
      },
      {
        canvas: [{ type: 'line', x1: 0, y1: 6, x2: 523, y2: 6, lineWidth: 0.5 }],
        margin: [0, 0, 0, 8],
      },
      {
        columns: [
          { width: '*', stack: partyBlock('To', s.buyer) },
          {
            width: 220,
            table: {
              widths: ['*', 'auto'],
              body: [
                [{ text: 'Account summary', bold: true, colSpan: 2 }, ''],
                ['Opening balance', { text: rupee(s.openingPaise), alignment: 'right' }],
                ['Invoiced amount', { text: rupee(s.invoicedPaise), alignment: 'right' }],
                [
                  'Amount received and credited',
                  { text: rupee(s.receivedPaise), alignment: 'right' },
                ],
                [
                  { text: 'Balance due', bold: true },
                  { text: rupee(s.closingPaise), alignment: 'right', bold: true },
                ],
              ],
            },
            layout: 'lightHorizontalLines',
          },
        ],
        margin: [0, 0, 0, 10],
      },
      {
        table: {
          headerRows: 1,
          widths: [58, 70, 80, '*', 64, 64, 70],
          body: [
            ['Date', 'Type', 'Number', 'Details', 'Debit', 'Credit', 'Balance'].map((h, i) => ({
              text: h,
              style: 'th',
              alignment: i >= 4 ? 'right' : 'left',
            })),
            [
              formatDateIn(s.from),
              'Opening balance',
              '',
              '',
              '',
              '',
              { text: money(s.openingPaise), alignment: 'right' },
            ],
            ...s.rows.map((r) => [
              formatDateIn(r.date),
              r.type,
              r.number,
              { text: r.detail, style: 'small' },
              { text: r.debitPaise ? money(r.debitPaise) : '', alignment: 'right' },
              { text: r.creditPaise ? money(r.creditPaise) : '', alignment: 'right' },
              { text: money(r.balancePaise), alignment: 'right' },
            ]),
          ],
        },
        layout: 'lightHorizontalLines',
      },
      {
        columns: [
          { width: '*', text: '' },
          {
            width: 260,
            margin: [0, 12, 0, 0],
            table: {
              widths: s.ageing.map(() => '*'),
              body: [
                s.ageing.map(([label]) => ({ text: label, style: 'th', alignment: 'right' })),
                s.ageing.map(([, value]) => ({ text: money(value), alignment: 'right' })),
              ],
            },
            layout: 'lightHorizontalLines',
          },
        ],
      },
    ],
    styles: {
      title: { fontSize: 14, bold: true },
      label: { fontSize: 7.5, color: '#666666', bold: true },
      th: { bold: true, fontSize: 8, color: '#333333' },
      small: { fontSize: 7.5, color: '#555555' },
    },
  };
}

/** Every string in a document definition (tests use it to check what is printed). */
export function printedText(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(printedText);
  if (node && typeof node === 'object')
    return Object.entries(node).flatMap(([k, v]) =>
      k === 'styles' || k === 'style' || k === 'alignment' ? [] : printedText(v),
    );
  return [];
}
