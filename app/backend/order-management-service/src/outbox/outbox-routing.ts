/**
 * Who receives each published OMS event (Build Spec 1 §12 "Consumers"). Each subscriber has
 * its own Bull queue so a slow or failing consumer never holds up the others.
 * `webhooks.events` receives every event: §11 "every event in section 12 can be subscribed";
 * the webhook worker filters by each brand's subscriptions.
 */
export const OUTBOX_QUEUES = {
  wms: 'wms.events',
  books: 'books.events',
  recon: 'recon.events',
  webhooks: 'webhooks.events',
  notifications: 'notifications.events',
} as const;

export type OutboxQueueName = (typeof OUTBOX_QUEUES)[keyof typeof OUTBOX_QUEUES];

const { wms, books, recon, webhooks, notifications } = OUTBOX_QUEUES;

/** Exact event name, or a `prefix.*` wildcard, to subscriber queues (webhooks added below). */
const ROUTES: Record<string, OutboxQueueName[]> = {
  // Books may post prepaid revenue; Recon stores expected values; WMS waits for allocation.
  'oms.order.created': [books, recon],
  // WMS ignores it unless the order is allocated (consumer-side check).
  'oms.order.updated': [recon, wms],
  'oms.order.confirmed': [wms, books],
  'oms.order.on_hold': [wms, books],
  'oms.order.released': [wms, books],
  'oms.order.cancelled': [wms, books],
  'oms.order.allocated': [wms],
  'oms.order.deallocated': [wms],
  'oms.order.invoiced': [books, recon],
  'oms.invoice.*': [books, recon],
  'oms.shipment.*': [books, recon, wms, notifications],
  'oms.return.*': [wms, books, recon],
  'oms.refund.*': [books, recon],
  'oms.customer.*': [books],
  // Audit, reports and the decision log are read inside OMS: no other module subscribes.
  'oms.channel.inventory_pushed': [],
  'oms.allocation.decided': [],
  // Ops alert on an SLA breach (ClickPost parity C3); channel wiring with BSP/SES later.
  'oms.sla.breached': [notifications],
};

/** Subscriber queues for one event type; unknown OMS events still go to webhooks. */
export function queuesFor(eventType: string): OutboxQueueName[] {
  const wildcard = eventType.slice(0, eventType.lastIndexOf('.')) + '.*';
  const direct = ROUTES[eventType] ?? ROUTES[wildcard] ?? [];
  return [...new Set<OutboxQueueName>([...direct, webhooks])];
}
