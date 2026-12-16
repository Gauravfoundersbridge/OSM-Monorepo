// Sample NDR cases for demos and while the API is unreachable. Marked by the SampleBanner.
import {
  AGE_BUCKETS,
  FINAL_NDR_STATUSES,
  NDR_TABS,
  NdrActionName,
  NdrCaseRecord,
  NdrListQuery,
  NdrPage,
  NdrStatus,
  NdrSummary,
  reasonLabel,
} from './types';

const HOUR = 3600_000;
const COURIERS = [
  { id: 'sample-ca-1', name: 'Delhivery' },
  { id: 'sample-ca-2', name: 'Bluedart Air' },
  { id: 'sample-ca-3', name: 'Xpressbees Surface' },
];
const REASONS: [string, string][] = [
  ['customer_unavailable', 'Consignee unavailable'],
  ['customer_not_contactable', 'Customer phone switched off'],
  ['address_issue', 'Address incomplete - landmark needed'],
  ['refused', 'Consignee refused to accept'],
  ['cod_not_ready', 'COD amount not ready'],
  ['out_of_delivery_area', 'ODA - beyond service area'],
];
const CITIES: [string, string][] = [
  ['Pune', '411014'],
  ['Jaipur', '302017'],
  ['Lucknow', '226010'],
  ['Kochi', '682020'],
  ['Guwahati', '781006'],
];
const PLAN: [NdrStatus, number][] = [
  ['open', 3],
  ['awaiting_customer', 3],
  ['customer_responded', 1],
  ['action_sent', 2],
  ['reattempt_scheduled', 2],
  ['converted_to_rto', 1],
  ['delivered_after_ndr', 2],
  ['closed', 1],
];

export function availableFor(status: NdrStatus): NdrActionName[] {
  if (FINAL_NDR_STATUSES.includes(status)) return ['note'];
  if (status === 'action_sent') return ['courier_ack', 'rto', 'assign', 'note', 'close'];
  if (status === 'reattempt_scheduled') return ['rto', 'assign', 'note', 'close'];
  return ['contact', 'reattempt', 'update_address', 'rto', 'mark_fake', 'assign', 'note', 'close'];
}

function build(): NdrCaseRecord[] {
  const now = Date.now();
  const cases: NdrCaseRecord[] = [];
  let n = 0;
  for (const [status, count] of PLAN) {
    for (let i = 0; i < count; i++, n++) {
      const courier = COURIERS[n % COURIERS.length];
      const [reasonCode, raw] = REASONS[n % REASONS.length];
      const [city, pincode] = CITIES[n % CITIES.length];
      const ageHours = 6 + ((n * 17) % 90);
      const raisedAt = new Date(now - ageHours * HOUR).toISOString();
      const attemptNo = 1 + (n % 3);
      const cod = n % 2 === 0;
      const value = 89900 + n * 23100;
      const final = FINAL_NDR_STATUSES.includes(status);
      const contacted = status !== 'open';
      cases.push({
        id: `sample-ndr-${n + 1}`,
        shipmentId: `sample-shp-${n + 1}`,
        orderId: `sample-o-${n + 1}`,
        orderNo: `WEB-${2100 + n}`,
        awb: `SBX${(4100230000 + n * 7919).toString()}`,
        courierAccountId: courier.id,
        courierName: courier.name,
        attemptNo,
        reasonCode,
        reasonLabel: reasonLabel(reasonCode),
        courierReasonRaw: raw,
        raisedAt,
        lastAttemptAt: raisedAt,
        ageHours,
        status,
        contactStatus: !contacted
          ? 'none'
          : status === 'awaiting_customer'
            ? n % 2
              ? 'read'
              : 'message_sent'
            : 'replied',
        customerResponse: ['customer_responded', 'action_sent', 'reattempt_scheduled'].includes(
          status,
        )
          ? 'deliver_on_date'
          : status === 'converted_to_rto'
            ? 'cancel'
            : null,
        action: ['action_sent', 'reattempt_scheduled', 'delivered_after_ndr'].includes(status)
          ? 'reattempt'
          : status === 'converted_to_rto'
            ? 'rto'
            : null,
        actionSentAt: ['action_sent', 'reattempt_scheduled'].includes(status)
          ? new Date(now - 2 * HOUR).toISOString()
          : null,
        actionChannel: ['action_sent', 'reattempt_scheduled'].includes(status)
          ? n % 2
            ? 'api'
            : 'email'
          : null,
        courierAck:
          status === 'action_sent'
            ? 'pending'
            : status === 'reattempt_scheduled'
              ? 'accepted'
              : null,
        deadlineAt: final ? null : new Date(now + (10 + n) * HOUR).toISOString(),
        codAmountPaise: cod ? value : 0,
        orderValuePaise: value,
        paymentMode: cod ? 'cod' : 'prepaid',
        priority: cod && value >= 150000,
        fakeAttempt: false,
        assignedTo: n % 4 === 0 ? 'desk' : null,
        locationId: 'sample-loc-1',
        locationName: 'Bengaluru main warehouse',
        destinationPincode: pincode,
        destinationCity: city,
        channel: n % 5 === 0 ? 'amazon' : 'shopify',
        customer: {
          name: `Customer ${n + 1}`,
          phoneMasked: '98•••••210',
          city,
          state: null,
          pincode,
        },
        shippingAddress: { line1: '••••', city, pincode },
        responsePayload: null,
        actionPayload: null,
        courierReference: null,
        outcome: final
          ? status === 'delivered_after_ndr'
            ? 'delivered'
            : status === 'converted_to_rto'
              ? 'rto'
              : 'closed'
          : null,
        closedAt: final ? new Date(now - HOUR).toISOString() : null,
        fakeAttemptNote: null,
        version: 1,
        attempts: Array.from({ length: attemptNo }, (_, a) => ({
          attemptNo: a + 1,
          at: new Date(now - (ageHours - a * 24) * HOUR).toISOString(),
          reasonCode,
          reasonLabel: reasonLabel(reasonCode),
          courierRemark: raw,
          location: `${city} hub`,
        })),
        contacts: contacted
          ? [
              {
                id: `sample-c-${n}`,
                channel: 'whatsapp',
                direction: 'out',
                template: 'ndr_action_prompt_v1',
                status: 'sent',
                outcome: null,
                body: null,
                createdAt: raisedAt,
                createdBy: 'automation',
              },
            ]
          : [],
        events: [
          {
            id: `sample-e-${n}`,
            kind: 'raised',
            summary: `NDR raised by ${courier.name}: ${raw}`,
            data: null,
            at: raisedAt,
            by: null,
          },
        ],
        availableActions: availableFor(status),
      });
    }
  }
  return cases;
}

let store: NdrCaseRecord[] | null = null;
const all = () => (store ??= build());

export function resetSampleNdr(): void {
  store = null;
}

const bucketOf = (hours: number) =>
  hours < 24 ? '0_24h' : hours < 48 ? '24_48h' : hours < 72 ? '48_72h' : '72h_plus';

export function sampleNdrPage(query: NdrListQuery = {}): NdrPage {
  const tab = query.tab ?? 'open';
  const facets: Record<string, number> = {};
  for (const t of NDR_TABS) facets[t] = all().filter((c) => c.status === t).length;
  facets.all = all().filter((c) => !FINAL_NDR_STATUSES.includes(c.status)).length;
  const q = query.q?.trim().toLowerCase();
  const rows = all().filter(
    (c) =>
      (tab === 'all' ? !FINAL_NDR_STATUSES.includes(c.status) : c.status === tab) &&
      (!query.courierAccountId || c.courierAccountId === query.courierAccountId) &&
      (!query.reason || c.reasonCode === query.reason) &&
      (!query.attempt ||
        (query.attempt === '3+' ? c.attemptNo >= 3 : String(c.attemptNo) === query.attempt)) &&
      (!query.ageBucket || bucketOf(c.ageHours) === query.ageBucket) &&
      (!query.responseStatus || c.contactStatus === query.responseStatus) &&
      (!query.pincode || c.destinationPincode?.startsWith(query.pincode)) &&
      (!query.assignedTo || c.assignedTo === query.assignedTo) &&
      (!query.priority || c.priority) &&
      (!q || c.orderNo.toLowerCase().includes(q) || (c.awb ?? '').toLowerCase().includes(q)),
  );
  rows.sort(
    (a, b) => Number(b.priority) - Number(a.priority) || b.raisedAt.localeCompare(a.raisedAt),
  );
  return {
    items: rows,
    nextCursor: null,
    total: rows.length,
    facets: { tab: facets },
    sample: true,
  };
}

export function sampleNdrSummary(): NdrSummary {
  const cases = all();
  const active = cases.filter((c) => !FINAL_NDR_STATUSES.includes(c.status));
  const byTab: NdrSummary['byTab'] = {};
  for (const t of NDR_TABS) byTab[t] = cases.filter((c) => c.status === t).length;
  const byAge: NdrSummary['byAge'] = {};
  for (const b of AGE_BUCKETS) byAge[b] = active.filter((c) => bucketOf(c.ageHours) === b).length;
  const reasons = new Map<string, number>();
  for (const c of cases)
    reasons.set(c.reasonCode ?? 'other', (reasons.get(c.reasonCode ?? 'other') ?? 0) + 1);
  const delivered = cases.filter((c) => c.status === 'delivered_after_ndr');
  const resolved = cases.filter((c) =>
    ['delivered_after_ndr', 'converted_to_rto'].includes(c.status),
  );
  return {
    open: active.length,
    byTab,
    byAge,
    byReason: [...reasons].map(([reasonCode, count]) => ({
      reasonCode,
      label: reasonLabel(reasonCode),
      count,
    })),
    byCourier: COURIERS.map((c) => {
      const mine = cases.filter((x) => x.courierAccountId === c.id);
      const d = mine.filter((x) => x.status === 'delivered_after_ndr').length;
      const r = mine.filter((x) => x.status === 'converted_to_rto').length;
      return {
        courierAccountId: c.id,
        name: c.name,
        cases: mine.length,
        deliveredAfterNdr: d,
        rto: r,
        conversionRate: d + r ? d / (d + r) : null,
      };
    }),
    byAttempt: {
      '1': cases.filter((c) => c.attemptNo === 1).length,
      '2': cases.filter((c) => c.attemptNo === 2).length,
      '3+': cases.filter((c) => c.attemptNo >= 3).length,
    },
    responseRate:
      cases.filter((c) => c.contactStatus === 'replied').length /
      Math.max(1, cases.filter((c) => c.contactStatus !== 'none').length),
    avgHoursToAction: 5.4,
    conversionRate: resolved.length ? delivered.length / resolved.length : null,
    rtoSavedPaise: delivered.reduce((s, c) => s + c.orderValuePaise, 0),
    fakeAttemptRate: 0.04,
  };
}

export function sampleNdrCase(id: string): NdrCaseRecord {
  const found = all().find((c) => c.id === id);
  if (!found) throw new Error(`NDR ${id} not found`);
  return found;
}

/** Applies an action to a sample case in this tab only (rough mirror of the API's flow). */
export function sampleNdrAct(
  id: string,
  action: string,
  payload: Record<string, unknown> = {},
): NdrCaseRecord {
  const c = sampleNdrCase(id);
  const now = new Date().toISOString();
  const event = (kind: string, summary: string) =>
    c.events.push({
      id: `sample-e-${c.events.length + 1}-${id}`,
      kind,
      summary,
      data: payload,
      at: now,
      by: 'you',
    });
  switch (action) {
    case 'contact':
      if (payload.channel === 'call') {
        c.contactStatus = 'call_logged';
        event('contact', `Call logged: ${String(payload.outcome ?? '')}`);
      } else {
        c.contactStatus = 'message_sent';
        c.status = 'awaiting_customer';
        event('contact', 'WhatsApp prompt sent');
      }
      break;
    case 'reattempt':
    case 'update_address':
    case 'simulate_reply':
      c.action = action === 'update_address' ? 'update_address' : 'reattempt';
      c.actionSentAt = now;
      c.actionChannel = 'api';
      c.courierAck = 'accepted';
      c.status = 'reattempt_scheduled';
      if (action === 'simulate_reply') {
        c.contactStatus = 'replied';
        c.customerResponse =
          payload.button === 'change_address' ? 'new_address' : 'deliver_on_date';
        if (payload.button === 'cancel_order') {
          c.status = 'converted_to_rto';
          c.action = 'rto';
          c.customerResponse = 'cancel';
        }
      }
      event('action', `${c.action === 'rto' ? 'RTO' : 'Re-attempt'} sent to ${c.courierName}`);
      break;
    case 'rto':
      c.status = 'converted_to_rto';
      c.action = 'rto';
      c.outcome = 'rto';
      c.closedAt = now;
      event('action', 'Converted to RTO');
      break;
    case 'mark_fake':
      c.fakeAttempt = true;
      c.fakeAttemptNote = String(payload.statement ?? '');
      c.reasonCode = 'fake_attempt_suspected';
      c.reasonLabel = reasonLabel('fake_attempt_suspected');
      event('fake_attempt', 'Marked fake attempt; dispute sent to courier');
      break;
    case 'courier_ack':
      c.courierAck = payload.accepted ? 'accepted' : 'rejected';
      if (payload.accepted) c.status = 'reattempt_scheduled';
      event('courier_ack', `Courier ${payload.accepted ? 'accepted' : 'rejected'} the action`);
      break;
    case 'assign':
      c.assignedTo = (payload.assignedTo as string | null) ?? null;
      event('assign', c.assignedTo ? `Assigned to ${c.assignedTo}` : 'Unassigned');
      break;
    case 'note':
      event('note', String(payload.note ?? ''));
      break;
    case 'close':
      c.status = 'closed';
      c.outcome = 'closed';
      c.closedAt = now;
      event('closed', 'Closed by the desk');
      break;
  }
  c.availableActions = availableFor(c.status);
  c.version += 1;
  return c;
}
