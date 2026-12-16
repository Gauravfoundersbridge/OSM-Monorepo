/** Reasons catalogue `sla_breach` (Build Spec 1 §10 "breach reasons captured when the desk resolves"). */
export const SLA_BREACH_REASONS = [
  'courier_delay',
  'stock_issue',
  'warehouse_capacity',
  'address_issue',
  'customer_request',
  'system_issue',
  'other',
] as const;
export type SlaBreachReason = (typeof SLA_BREACH_REASONS)[number];

export const SLA_BREACH_REASON_LABELS: Record<SlaBreachReason, string> = {
  courier_delay: 'Courier delay',
  stock_issue: 'Stock issue',
  warehouse_capacity: 'Warehouse capacity',
  address_issue: 'Address issue',
  customer_request: 'Customer request',
  system_issue: 'System issue',
  other: 'Other',
};

export const slaBreachReasonCatalogue = (): { code: string; label: string }[] =>
  SLA_BREACH_REASONS.map((code) => ({ code, label: SLA_BREACH_REASON_LABELS[code] }));
