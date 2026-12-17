import { Conditions, PostingTemplate, TemplateLine } from '../posting/template';

/**
 * The default posting rules of Spec 3 §9, shipped with the D2C chart (B7). Each is an
 * ordinary versioned posting rule once installed: the accountant may change accounts
 * (a new version), never the events. Keys are stable and saved on the installed rule.
 *
 * Shapes of the events: `event-contracts.ts`. Sub-ledger references make control
 * accounts tie item by item: `order` (gateway, COD, marketplace receivables and refunds
 * owed), `awb` (freight accrual), `settlement`, `courier_invoice`.
 */
export interface DefaultRule {
  key: string;
  eventType: string;
  name: string;
  /** Lower runs first; defaults sit after hand-made rules (priority 100). */
  priority: number;
  conditions: Conditions;
  template: PostingTemplate;
  /** One line for the rule catalogue: the journal in words. */
  summary: string;
}

const GST_HEADS = ['cgst', 'sgst', 'igst', 'cess'] as const;

function line(
  account: string,
  side: 'debit' | 'credit',
  amount: string | string[],
  extra: Partial<TemplateLine> = {},
): TemplateLine {
  return { account, side, amount, ...extra };
}

/** Output GST heads from `data.totals`, on one side. */
function outputGst(side: 'debit' | 'credit'): TemplateLine[] {
  return GST_HEADS.map((head) =>
    line(`output_gst.${head}`, side, `data.totals.${head}_paise`, { optional: true }),
  );
}

/** Input GST heads from a split object (`data.gst_on_fees`). */
function inputGst(path: string): TemplateLine[] {
  return GST_HEADS.map((head) =>
    line(`input_gst.${head}`, 'debit', `${path}.${head}_paise`, { optional: true }),
  );
}

const order = { kind: 'order', id: 'data.order_id' };
const DELIVERY: Conditions = { 'settings.revenue_recognition': 'delivery' };
const DISPATCH: Conditions = { 'settings.revenue_recognition': { ne: 'delivery' } };

type Mode = 'prepaid' | 'cod' | 'marketplace';
const MODES: Mode[] = ['prepaid', 'cod', 'marketplace'];

/** The control account an order's money sits in until the channel pays. */
function receivable(mode: Mode): string {
  return mode === 'prepaid'
    ? 'gateway_receivable.{{data.gateway}}'
    : mode === 'cod'
      ? 'cod_receivable.{{data.courier}}'
      : 'marketplace_receivable.{{data.platform}}';
}

const MODE_LABEL: Record<Mode, string> = {
  prepaid: 'website prepaid',
  cod: 'website COD',
  marketplace: 'marketplace',
};

/** Revenue lines of a sale: goods by channel, shipping charges, or both deferred. */
function revenue(
  side: 'debit' | 'credit',
  deferred: boolean,
  goods = 'sales_revenue',
): TemplateLine[] {
  return deferred
    ? [
        line('deferred_revenue', side, [
          'data.totals.goods_taxable_paise',
          'data.totals.shipping_taxable_paise',
        ]),
      ]
    : [
        line(
          goods === 'sales_revenue' ? 'sales_revenue.{{data.channel}}' : goods,
          side,
          'data.totals.goods_taxable_paise',
        ),
        line('shipping_income', side, 'data.totals.shipping_taxable_paise', { optional: true }),
      ];
}

function roundOff(side: 'debit' | 'credit'): TemplateLine {
  return line('round_off', side, 'data.totals.round_off_paise', { optional: true });
}

function orderInvoiced(mode: Mode, deferred: boolean): DefaultRule {
  return {
    key: `order-invoiced:${mode}${deferred ? ':deferred' : ''}`,
    eventType: 'oms.order.invoiced',
    name: `Order invoiced (${MODE_LABEL[mode]}${deferred ? ', revenue at delivery' : ''})`,
    priority: 500,
    conditions: {
      'data.payment_mode': mode,
      ...(mode === 'marketplace' ? {} : deferred ? DELIVERY : DISPATCH),
    },
    template: {
      narration: '{{data.invoice_no}} {{data.platform}} order {{data.order_id}}',
      date: 'data.invoice_date',
      sourceId: 'data.invoice_id',
      lines: [
        line(receivable(mode), 'debit', 'data.totals.total_paise', { subLedger: order }),
        ...revenue('credit', deferred),
        ...outputGst('credit'),
        roundOff('credit'),
      ],
    },
    summary: `Dr ${receivableLabel(mode)} · Cr ${deferred ? 'Deferred revenue' : 'Sales (by channel), Shipping charges'} · Cr Output GST`,
  };
}

function receivableLabel(mode: Mode): string {
  return mode === 'prepaid'
    ? 'Gateway receivable'
    : mode === 'cod'
      ? 'COD receivable'
      : 'Marketplace receivable';
}

/** Where the money of a reversed sale goes: the control, or a refund owed to the customer. */
function reversalCredit(event: 'cancel' | 'rto' | 'return', mode: Mode): string {
  if (mode === 'marketplace') return receivable(mode);
  if (mode === 'prepaid') return 'customer_advances';
  return event === 'return' ? 'customer_advances' : receivable(mode);
}

function saleReversal(
  event: 'cancel' | 'rto' | 'return',
  mode: Mode,
  deferred: boolean,
): DefaultRule {
  const type =
    event === 'cancel'
      ? 'oms.order.cancelled'
      : event === 'rto'
        ? 'oms.shipment.rto_delivered'
        : 'wms.return.received';
  const label =
    event === 'cancel' ? 'Order cancelled' : event === 'rto' ? 'RTO delivered' : 'Return received';
  const credit = reversalCredit(event, mode);
  const lines: TemplateLine[] = [
    ...(event === 'return' ? revenue('debit', false, 'sales_returns') : revenue('debit', deferred)),
    ...outputGst('debit'),
    roundOff('debit'),
    line(credit, 'credit', 'data.totals.total_paise', { subLedger: order }),
  ];
  if (event === 'rto')
    lines.push(
      line('rto_cost', 'debit', 'data.expected_rto_cost_paise', { optional: true }),
      line('freight_accrual.{{data.courier}}', 'credit', 'data.expected_rto_cost_paise', {
        optional: true,
        subLedger: { kind: 'awb', id: 'data.awb' },
      }),
    );
  return {
    key: `${event === 'cancel' ? 'order-cancelled' : event === 'rto' ? 'rto-delivered' : 'return-received'}:${mode}${deferred ? ':deferred' : ''}`,
    eventType: type,
    name: `${label} (${MODE_LABEL[mode]}${deferred ? ', revenue at delivery' : ''})`,
    priority: 500,
    conditions: {
      'data.payment_mode': mode,
      ...(mode === 'marketplace' || event === 'return' ? {} : deferred ? DELIVERY : DISPATCH),
    },
    template: {
      narration: `${label} {{data.order_id}}`,
      date: 'data.reversal_date',
      sourceId: 'data.reversal_id',
      lines,
    },
    summary:
      `Credit note: Dr ${event === 'return' ? 'Sales returns' : deferred ? 'Deferred revenue' : 'Sales'} · Dr Output GST · Cr ${credit === 'customer_advances' ? 'Refund owed to the customer' : receivableLabel(mode)}` +
      (event === 'rto' ? ' · Dr RTO cost · Cr Freight accrual' : ''),
  };
}

const SALES: DefaultRule[] = [
  ...MODES.map((m) => orderInvoiced(m, false)),
  orderInvoiced('prepaid', true),
  orderInvoiced('cod', true),
  {
    key: 'shipment-delivered:deferred',
    eventType: 'oms.shipment.delivered',
    name: 'Delivered: recognise deferred revenue',
    priority: 500,
    conditions: { ...DELIVERY, 'data.payment_mode': { in: ['prepaid', 'cod'] } },
    template: {
      narration: 'Delivered {{data.order_id}}',
      date: 'data.delivered_on',
      sourceId: 'data.invoice_id',
      lines: [
        line('deferred_revenue', 'debit', [
          'data.totals.goods_taxable_paise',
          'data.totals.shipping_taxable_paise',
        ]),
        line('sales_revenue.{{data.channel}}', 'credit', 'data.totals.goods_taxable_paise'),
        line('shipping_income', 'credit', 'data.totals.shipping_taxable_paise', {
          optional: true,
        }),
      ],
    },
    summary: 'Dr Deferred revenue · Cr Sales (by channel), Shipping charges',
  },
  {
    key: 'shipment-delivered:at-dispatch',
    eventType: 'oms.shipment.delivered',
    name: 'Delivered (revenue already at dispatch)',
    priority: 510,
    conditions: {},
    template: { noJournal: true, lines: [] },
    summary: 'Nothing: revenue was booked at dispatch',
  },
  ...MODES.map((m) => saleReversal('cancel', m, false)),
  saleReversal('cancel', 'prepaid', true),
  saleReversal('cancel', 'cod', true),
  ...MODES.map((m) => saleReversal('rto', m, false)),
  saleReversal('rto', 'prepaid', true),
  saleReversal('rto', 'cod', true),
  ...MODES.map((m) => saleReversal('return', m, false)),
  {
    key: 'refund-executed:gateway',
    eventType: 'oms.refund.executed',
    name: 'Refund through the gateway',
    priority: 500,
    conditions: { 'data.via': 'gateway' },
    template: {
      narration: 'Refund {{data.refund_id}} order {{data.order_id}}',
      date: 'data.refunded_on',
      sourceId: 'data.refund_id',
      lines: [
        line('customer_advances', 'debit', 'data.amount_paise', { subLedger: order }),
        line('gateway_receivable.{{data.gateway}}', 'credit', 'data.amount_paise', {
          subLedger: order,
        }),
      ],
    },
    summary: 'Dr Refund owed to the customer · Cr Gateway receivable (comes off the payout)',
  },
  {
    key: 'refund-executed:bank',
    eventType: 'oms.refund.executed',
    name: 'Refund paid from the bank',
    priority: 500,
    conditions: { 'data.via': 'bank' },
    template: {
      narration: 'Refund {{data.refund_id}} order {{data.order_id}}',
      date: 'data.refunded_on',
      sourceId: 'data.refund_id',
      lines: [
        line('customer_advances', 'debit', 'data.amount_paise', { subLedger: order }),
        line('bank_clearing', 'credit', 'data.amount_paise'),
      ],
    },
    summary: 'Dr Refund owed to the customer · Cr Bank clearing',
  },
  {
    key: 'refund-executed:marketplace',
    eventType: 'oms.refund.executed',
    name: 'Refund by the marketplace',
    priority: 500,
    conditions: { 'data.via': 'marketplace' },
    template: { noJournal: true, lines: [] },
    summary: 'Nothing: the marketplace refunds and it shows in its settlement',
  },
  {
    key: 'shipment-picked-up',
    eventType: 'oms.shipment.picked_up',
    name: 'Freight accrual at pickup',
    priority: 500,
    conditions: {},
    template: {
      narration: 'Freight {{data.courier}} AWB {{data.awb}}',
      sourceId: 'data.awb',
      lines: [
        line('freight_expense_expected', 'debit', 'data.expected_freight_paise'),
        line('freight_accrual.{{data.courier}}', 'credit', 'data.expected_freight_paise', {
          subLedger: { kind: 'awb', id: 'data.awb' },
        }),
      ],
    },
    summary: 'Dr Courier freight (expected) · Cr Freight accrual (by courier)',
  },
];

const warehouse = { warehouse: '{{data.warehouse}}' };

const INVENTORY: DefaultRule[] = [
  {
    key: 'package-packed',
    eventType: 'wms.package.packed',
    name: 'Cost of goods sold at dispatch',
    priority: 500,
    conditions: {},
    template: {
      narration: 'COGS order {{data.order_id}}',
      sourceId: 'data.package_id',
      lines: [
        line('cogs', 'debit', 'data.cost_paise', { subLedger: order, dimensions: warehouse }),
        line('inventory', 'credit', 'data.cost_paise', { dimensions: warehouse }),
      ],
    },
    summary: 'Dr Cost of goods sold · Cr Inventory (FIFO cost from WMS)',
  },
  {
    key: 'return-graded:restock',
    eventType: 'wms.return.graded',
    name: 'Return restocked',
    priority: 500,
    conditions: { 'data.grade': 'restock' },
    template: {
      narration: 'Return {{data.return_id}} restocked',
      sourceId: 'data.return_id',
      lines: [
        line('inventory', 'debit', 'data.cost_paise', { dimensions: warehouse }),
        line('cogs', 'credit', 'data.cost_paise', { subLedger: order }),
      ],
    },
    summary: 'Dr Inventory · Cr Cost of goods sold (original cost)',
  },
  {
    key: 'return-graded:scrap',
    eventType: 'wms.return.graded',
    name: 'Return scrapped',
    priority: 500,
    conditions: { 'data.grade': 'scrap' },
    template: {
      narration: 'Return {{data.return_id}} scrapped',
      sourceId: 'data.return_id',
      lines: [
        line('damage_expense', 'debit', 'data.cost_paise', { dimensions: warehouse }),
        line('cogs', 'credit', 'data.cost_paise', { subLedger: order }),
      ],
    },
    summary: 'Dr Damaged and scrapped stock · Cr Cost of goods sold',
  },
  {
    key: 'stock-adjusted:shrinkage',
    eventType: 'wms.stock.adjusted',
    name: 'Stock count difference',
    priority: 500,
    conditions: { 'data.reason': { ne: 'damage' } },
    template: {
      narration: 'Stock adjustment {{data.adjustment_id}} ({{data.reason}})',
      sourceId: 'data.adjustment_id',
      lines: [
        line('inventory', 'debit', 'data.value_paise', { dimensions: warehouse }),
        line('inventory_shrinkage', 'credit', 'data.value_paise', { dimensions: warehouse }),
      ],
    },
    summary: 'Loss: Dr Inventory shrinkage · Cr Inventory; gain: the reverse',
  },
  {
    key: 'stock-adjusted:damage',
    eventType: 'wms.stock.adjusted',
    name: 'Stock damaged',
    priority: 500,
    conditions: { 'data.reason': 'damage' },
    template: {
      narration: 'Stock damaged {{data.adjustment_id}}',
      sourceId: 'data.adjustment_id',
      lines: [
        line('inventory', 'debit', 'data.value_paise', { dimensions: warehouse }),
        line('damage_expense', 'credit', 'data.value_paise', { dimensions: warehouse }),
      ],
    },
    summary: 'Dr Damaged and scrapped stock · Cr Inventory',
  },
  {
    key: 'transfer-dispatched',
    eventType: 'wms.transfer.dispatched',
    name: 'Stock transfer dispatched',
    priority: 500,
    conditions: { 'data.inter_entity': { ne: true } },
    template: {
      narration: 'Transfer {{data.transfer_id}} {{data.from_warehouse}} to {{data.to_warehouse}}',
      sourceId: 'data.transfer_id',
      lines: [
        line('stock_in_transit', 'debit', 'data.value_paise', {
          subLedger: { kind: 'transfer', id: 'data.transfer_id' },
        }),
        line('inventory', 'credit', 'data.value_paise', {
          dimensions: { warehouse: '{{data.from_warehouse}}' },
        }),
      ],
    },
    summary: 'Dr Stock in transit · Cr Inventory (source)',
  },
  {
    key: 'transfer-received',
    eventType: 'wms.transfer.received',
    name: 'Stock transfer received',
    priority: 500,
    conditions: { 'data.inter_entity': { ne: true } },
    template: {
      narration: 'Transfer {{data.transfer_id}} received at {{data.to_warehouse}}',
      sourceId: 'data.transfer_id',
      lines: [
        line('inventory', 'debit', 'data.value_paise', {
          dimensions: { warehouse: '{{data.to_warehouse}}' },
        }),
        line('stock_in_transit', 'credit', 'data.value_paise', {
          subLedger: { kind: 'transfer', id: 'data.transfer_id' },
        }),
      ],
    },
    summary: 'Dr Inventory (destination) · Cr Stock in transit',
  },
];

const ordersCleared = (account: string): TemplateLine =>
  line(account, 'credit', 'item.amount_paise', {
    foreach: 'data.orders',
    subLedger: { kind: 'order', id: 'item.order_id' },
  });

function recovery(via: 'bank' | 'settlement', asExpense: boolean): DefaultRule {
  return {
    key: `recovery:${via}${asExpense ? ':expense' : ''}`,
    eventType: 'recon.recovery.realised',
    name: `Recovery ${via === 'bank' ? 'received in the bank' : 'paid in a settlement'}${asExpense ? ' (reduces the expense)' : ''}`,
    priority: 500,
    conditions: {
      'data.memo': { ne: true },
      'data.received_via': via,
      'settings.recovery_posting': asExpense ? 'reverse_expense' : { ne: 'reverse_expense' },
    },
    template: {
      narration: 'Recovery {{data.recovery_id}} case {{data.case_id}}',
      date: 'data.realised_on',
      sourceId: 'data.recovery_id',
      lines: [
        line(
          via === 'bank' ? 'bank_clearing' : 'marketplace_receivable.{{data.platform}}',
          'debit',
          'data.amount_paise',
        ),
        line(asExpense ? '{{data.expense_key}}' : 'recovery_income', 'credit', 'data.amount_paise'),
      ],
    },
    summary: `Dr ${via === 'bank' ? 'Bank clearing' : 'Marketplace receivable'} · Cr ${asExpense ? 'the original expense' : 'Recovery income'}`,
  };
}

function variance(against: 'marketplace' | 'gateway' | 'cod' | 'courier'): DefaultRule {
  const account =
    against === 'marketplace'
      ? 'marketplace_receivable.{{data.platform}}'
      : against === 'gateway'
        ? 'gateway_receivable.{{data.gateway}}'
        : against === 'cod'
          ? 'cod_receivable.{{data.courier}}'
          : 'freight_dispute_receivable';
  return {
    key: `variance:${against}`,
    eventType: 'recon.variance.accepted',
    name: `Accepted difference (${against})`,
    priority: 500,
    conditions: { 'data.against': against },
    template: {
      narration: 'Accepted difference {{data.variance_id}} ({{data.reason_code}})',
      date: 'data.accepted_on',
      sourceId: 'data.variance_id',
      lines: [
        line('fee_trueup', 'debit', 'data.amount_paise', {
          dimensions: { reason_code: '{{data.reason_code}}' },
        }),
        line(account, 'credit', 'data.amount_paise', {
          ...(against === 'courier' ? {} : { subLedger: order }),
          dimensions: { reason_code: '{{data.reason_code}}' },
        }),
      ],
    },
    summary: `Dr Fee true-up · Cr ${against === 'courier' ? 'Freight dispute receivable' : `${against === 'cod' ? 'COD' : against[0].toUpperCase() + against.slice(1)} receivable`}`,
  };
}

const RECON: DefaultRule[] = [
  {
    key: 'settlement:marketplace',
    eventType: 'recon.settlement.matched',
    name: 'Marketplace settlement',
    priority: 500,
    conditions: { 'data.kind': 'marketplace' },
    template: {
      narration: '{{data.platform}} settlement {{data.settlement_id}}',
      date: 'data.payout_date',
      sourceId: 'data.settlement_id',
      lines: [
        line('bank_clearing', 'debit', 'data.net_payout_paise', {
          subLedger: { kind: 'settlement', id: 'data.settlement_id' },
        }),
        line('marketplace_fee.{{item.fee_type}}', 'debit', 'item.amount_paise', {
          foreach: 'data.fees',
        }),
        ...inputGst('data.gst_on_fees'),
        line('tcs_receivable_gst', 'debit', 'data.tcs_paise', { optional: true }),
        line('tds_receivable_194o', 'debit', 'data.tds_paise', { optional: true }),
        line('fee_trueup', 'debit', 'data.trueup_paise', { optional: true }),
        ordersCleared('marketplace_receivable.{{data.platform}}'),
      ],
    },
    summary:
      'Dr Bank clearing · Dr Marketplace fees by type · Dr Input GST on fees · Dr GST TCS · Dr TDS 194-O · Cr Marketplace receivable (per order)',
  },
  {
    key: 'settlement:gateway',
    eventType: 'recon.settlement.matched',
    name: 'Gateway settlement',
    priority: 500,
    conditions: { 'data.kind': 'gateway' },
    template: {
      narration: '{{data.gateway}} settlement {{data.settlement_id}}',
      date: 'data.payout_date',
      sourceId: 'data.settlement_id',
      lines: [
        line('bank_clearing', 'debit', 'data.net_payout_paise', {
          subLedger: { kind: 'settlement', id: 'data.settlement_id' },
        }),
        line('gateway_mdr', 'debit', 'data.mdr_paise'),
        ...inputGst('data.gst_on_mdr'),
        line('chargeback_expense', 'debit', 'data.chargebacks_paise', { optional: true }),
        ordersCleared('gateway_receivable.{{data.gateway}}'),
      ],
    },
    summary:
      'Dr Bank clearing · Dr Gateway MDR · Dr Input GST on MDR · Dr Chargebacks · Cr Gateway receivable (per order)',
  },
  {
    key: 'cod-remittance',
    eventType: 'recon.cod_remittance.matched',
    name: 'COD remittance',
    priority: 500,
    conditions: {},
    template: {
      narration: '{{data.courier}} COD remittance {{data.remittance_id}}',
      date: 'data.remitted_on',
      sourceId: 'data.remittance_id',
      lines: [
        line('bank_clearing', 'debit', 'data.net_paise', {
          subLedger: { kind: 'settlement', id: 'data.remittance_id' },
        }),
        line('cod_handling_fee', 'debit', 'data.cod_fee_paise'),
        ...inputGst('data.gst_on_fee'),
        ordersCleared('cod_receivable.{{data.courier}}'),
      ],
    },
    summary:
      'Dr Bank clearing · Dr COD handling fee · Dr Input GST · Cr COD receivable (per order)',
  },
  {
    key: 'courier-invoice',
    eventType: 'recon.courier_invoice.matched',
    name: 'Courier invoice',
    priority: 500,
    conditions: {},
    template: {
      narration: '{{data.courier}} invoice {{data.invoice_no}}',
      date: 'data.invoice_date',
      sourceId: 'data.courier_invoice_id',
      lines: [
        line('freight_accrual.{{data.courier}}', 'debit', 'item.accrued_paise', {
          foreach: 'data.shipments',
          subLedger: { kind: 'awb', id: 'item.awb' },
        }),
        line('freight_expense_expected', 'credit', 'data.accrued_total_paise'),
        line('freight_expense', 'debit', 'data.accepted_paise'),
        line('freight_dispute_receivable', 'debit', 'data.disputed_paise', { optional: true }),
        ...inputGst('data.gst'),
        line('accounts_payable', 'credit', 'data.total_paise', {
          party: 'data.vendor_id',
          subLedger: { kind: 'courier_invoice', id: 'data.invoice_no' },
        }),
      ],
    },
    summary:
      'Dr Freight accrual · Cr Freight expected (accrual reversed) · Dr Courier freight · Dr Freight dispute receivable · Dr Input GST · Cr Accounts payable',
  },
  recovery('bank', false),
  recovery('settlement', false),
  recovery('bank', true),
  recovery('settlement', true),
  {
    key: 'recovery:memo',
    eventType: 'recon.recovery.realised',
    name: 'Memo recovery',
    priority: 490,
    conditions: { 'data.memo': true },
    template: { noJournal: true, lines: [] },
    summary: 'Nothing: memo recoveries are tracked in Recon only',
  },
  variance('marketplace'),
  variance('gateway'),
  variance('cod'),
  variance('courier'),
];

export const DEFAULT_RULES: DefaultRule[] = [...SALES, ...INVENTORY, ...RECON];

/**
 * Spec 3 §9 rows that are not posting rules: Books' own documents post them (they own
 * their numbers and journals), so the catalogue points there instead.
 */
export const BUILT_IN_EVENTS: Array<{
  eventType: string;
  name: string;
  summary: string;
  where: string;
}> = [
  {
    eventType: 'wms.grn.posted',
    name: 'Goods received from the warehouse',
    summary: 'Dr Inventory · Cr GRNI at PO cost (a Goods Received note in Books)',
    where: 'Purchases › Goods Received (the B4 warehouse contract)',
  },
  {
    eventType: 'books.bill.posted',
    name: 'Bill against goods received',
    summary:
      'Dr GRNI · Dr Input GST · Cr Accounts payable; price difference to Purchase price variance',
    where: 'Purchases › Bills (three-way match)',
  },
  {
    eventType: 'books.landed_cost.posted',
    name: 'Landed cost',
    summary: 'Dr Inventory · Cr Accounts payable (freight or duty vendor)',
    where: 'Purchases › Bills › Landed cost',
  },
  {
    eventType: 'platform.approval.approved',
    name: 'Payment run paid',
    summary: 'Dr Accounts payable · Cr Bank, on the UTR',
    where: 'Purchases › Payment Runs › Pay',
  },
];

/** Event types whose posted journal also records a Books document (invoice, credit note). */
export const DOCUMENT_EVENTS = [
  'oms.order.invoiced',
  'oms.order.cancelled',
  'oms.shipment.rto_delivered',
  'wms.return.received',
] as const;
