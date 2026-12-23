/** Phase 9 risk scoring and expected values (Build Spec 1 §10; design note 10). */

export type RiskBand = 'low' | 'medium' | 'high';
export type ConfirmationStatus = 'awaiting_customer' | 'desk_call' | 'confirmed' | 'cancelled';

export interface RiskRuleFired {
  code: string;
  label: string;
  weight: number;
  detail?: string | null;
}

export interface RiskEvaluation {
  id: string;
  evaluatedAt: string;
  score: number;
  band: RiskBand;
  features: Record<string, unknown>;
  rulesFired: RiskRuleFired[];
  ruleVersion: string;
  outcome: string | null;
}

export interface RiskDetail {
  latest: RiskEvaluation | null;
  history: RiskEvaluation[];
}

export interface ExpectedAmounts {
  platformFeePaise: number;
  gatewayFeePaise: number;
  shippingPaise: number;
  packagingPaise: number;
  returnCostPaise: number;
  taxPaise: number;
  cogsPaise: number;
  marginPaise: number;
}

export interface ExpectedLine extends ExpectedAmounts {
  lineId: string;
  lineNo: number;
  sku: string;
}

export interface ExpectedValues {
  ruleVersion: string;
  computedAt: string;
  basis: { courierName: string | null; chargeableWeightG: number; boxPresetName: string | null };
  netPricePaise: number;
  lines: ExpectedLine[];
  totals: ExpectedAmounts;
}

export const RISK_BAND_LABELS: Record<RiskBand, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

export const CONFIRMATION_LABELS: Record<ConfirmationStatus, string> = {
  awaiting_customer: 'Awaiting customer (WhatsApp)',
  desk_call: 'Verify by call',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
};

/** Cost rows of the expected values block, in the order the spec's table lists them. */
export const EXPECTED_COLUMNS: [keyof ExpectedAmounts, string][] = [
  ['platformFeePaise', 'Platform fee'],
  ['gatewayFeePaise', 'Gateway fee'],
  ['shippingPaise', 'Shipping'],
  ['packagingPaise', 'Packaging'],
  ['returnCostPaise', 'Return cost'],
  ['taxPaise', 'Tax'],
  ['cogsPaise', 'COGS'],
];
