import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  addressQuality,
  isValidIndianMobile,
  pincodeRtoRate,
  pincodeTier,
  PincodeTier,
  RiskBand,
  RiskResult,
  scoreRisk,
} from '@oms/oms-domain';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Order } from '../orders/entities/order.entity';
import type { ChangeActor } from '../orders/status/order-status';
import { OrderSettingsService } from '../settings/order-settings.service';
import type { ConfirmationAndRiskSettings } from '../settings/p9-sections';
import { RiskEvaluation } from './risk-evaluation.entity';

/**
 * What the order should do after scoring (Build Spec 1 §10 bands; ClickPost COD verification):
 * - `auto_confirm`: low band and the payment rule allows it;
 * - `customer_confirmation`: medium band → WhatsApp Confirm / Cancel prompt;
 * - `desk_call`: high band → "verify by call" desk;
 * - `hold_risk`: high band with the fraud-flag auto-hold on;
 * - `hold_cod_limit`: COD above the per-order or pincode-tier limit;
 * - `desk_review`: low band but auto-confirm not allowed → stays Received for the desk;
 * - `recorded`: re-evaluation of an order past Received (stored, no status change).
 */
export type RiskOutcome =
  | 'auto_confirm'
  | 'customer_confirmation'
  | 'desk_call'
  | 'hold_risk'
  | 'hold_cod_limit'
  | 'desk_review'
  | 'recorded';

export type RiskTrigger = 'created' | 'edited' | 'manual';

export interface OutcomeInput {
  band: RiskBand;
  paymentMode: string;
  totalPaise: number;
  tier: PincodeTier;
  status: string;
}

/** Pure: band + payment + limits → outcome. */
export function decideOutcome(
  input: OutcomeInput,
  s: ConfirmationAndRiskSettings,
  autoHoldOnFraudFlag: boolean,
): RiskOutcome {
  if (input.status !== 'received') return 'recorded';
  const cod = input.paymentMode === 'cod';
  if (cod) {
    const limit = Math.min(
      s.codLimitPerOrderPaise,
      s.codLimitByPincodeTierPaise[input.tier] ?? s.codLimitPerOrderPaise,
    );
    if (limit > 0 && input.totalPaise > limit) return 'hold_cod_limit';
  }
  const band: RiskBand = s.riskEnabled ? input.band : 'low';
  if (band === 'high') return autoHoldOnFraudFlag ? 'hold_risk' : 'desk_call';
  if (band === 'medium') return 'customer_confirmation';
  const allowed = cod ? input.totalPaise < s.autoConfirmCodBelowPaise : s.autoConfirmPrepaid;
  return allowed ? 'auto_confirm' : 'desk_review';
}

export interface Assessment {
  evaluation: RiskEvaluation;
  outcome: RiskOutcome;
  result: RiskResult;
}

/**
 * Risk evaluation (Build Spec 1 §10 "Risk scoring", §9 `risk_evaluations`; design note 10).
 * Gathers the features from our own data, scores with `@oms/oms-domain`, stores the evaluation
 * and the order's risk fields. Status changes are applied by `OrdersService`, which owns
 * transitions.
 */
@Injectable()
export class RiskService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(RiskEvaluation) private readonly evaluations: Repository<RiskEvaluation>,
    private readonly settings: OrderSettingsService,
  ) {}

  async assess(
    manager: EntityManager,
    organisationId: string,
    orderId: string,
    trigger: RiskTrigger,
    actor: ChangeActor,
  ): Promise<Assessment> {
    const order = await manager.findOne(Order, {
      where: { id: orderId, organisationId },
      relations: { lines: true },
    });
    if (!order) throw new NotFoundException(`Order ${orderId} not found`);
    const all = await this.settings.get(organisationId);
    const s = all.confirmationAndRisk;
    const { features, tier } = await this.features(manager, order, s);
    const result = scoreRisk(features, s.rules, s.bands);
    const outcome =
      trigger === 'created'
        ? decideOutcome(
            {
              band: result.band,
              paymentMode: order.paymentMode,
              totalPaise: order.totalPaise,
              tier,
              status: order.status,
            },
            s,
            all.holds.autoHoldOnFraudFlag,
          )
        : 'recorded';
    const evaluation = await manager.save(
      manager.create(RiskEvaluation, {
        organisationId,
        orderId,
        score: result.score,
        band: result.band,
        features: { ...features, pincodeTier: tier } as Record<string, unknown>,
        rulesFired: result.rulesFired,
        ruleVersion: result.ruleVersion,
        outcome,
        trigger,
        createdBy: actor.by ?? null,
      }),
    );
    await manager.update(
      Order,
      { id: orderId, organisationId },
      {
        riskScore: result.score,
        riskBand: result.band,
        riskReasons: result.rulesFired.map((h) => h.label),
      },
    );
    return { evaluation, outcome, result };
  }

  /** `GET /orders/:id/risk`. */
  async view(organisationId: string, orderId: string) {
    const exists = await this.dataSource.query(
      `SELECT 1 FROM orders WHERE id = $1 AND organisation_id = $2`,
      [orderId, organisationId],
    );
    if (!exists.length) throw new NotFoundException(`Order ${orderId} not found`);
    const history = await this.evaluations.find({
      where: { organisationId, orderId },
      order: { evaluatedAt: 'DESC' },
      take: 50,
    });
    return { latest: history[0] ?? null, history };
  }

  private async features(manager: EntityManager, order: Order, s: ConfirmationAndRiskSettings) {
    const org = order.organisationId;
    const address = (order.shippingAddress ?? {}) as unknown as Record<string, string | undefined>;
    const billing = (order.billingAddress ?? null) as unknown as Record<
      string,
      string | undefined
    > | null;
    const pin = (address.pincode ?? '').trim();
    const phone = order.customerPhone ?? '';
    const skus = [...new Set((order.lines ?? []).map((l) => l.sku))].sort();

    const [pinRow] = await manager.query(
      `SELECT city, state FROM pincodes WHERE pincode = $1 LIMIT 1`,
      [pin],
    );
    const [history] = await manager.query(
      `SELECT count(*)::int AS shipments,
              count(*) FILTER (WHERE s.status IN ('rto_initiated','rto_in_transit','rto_delivered'))::int AS rtos
         FROM shipments s JOIN orders o ON o.id = s.order_id
        WHERE s.organisation_id = $1 AND o.shipping_address->>'pincode' = $2
          AND s.created_at > now() - interval '180 days' AND s.direction = 'forward'`,
      [org, pin],
    );
    const [customer] = order.customerPartyId
      ? await manager.query(
          `SELECT blocked FROM customers WHERE id = $1 AND organisation_id = $2`,
          [order.customerPartyId, org],
        )
      : [];
    const [counts] = await manager.query(
      `SELECT count(*) FILTER (WHERE status IN ('delivered','completed','returned'))::int AS delivered,
              count(*) FILTER (WHERE status = 'rto' AND updated_at > now() - make_interval(days => $4))::int AS rtos
         FROM orders
        WHERE organisation_id = $1 AND id <> $2
          AND (customer_party_id = $3 OR ($3::uuid IS NULL AND customer_phone = $5))`,
      [org, order.id, order.customerPartyId ?? null, s.rules.repeatRto.days, phone],
    );
    const [dup] = await manager.query(
      `SELECT count(*)::int AS n FROM orders o
        WHERE o.organisation_id = $1 AND o.id <> $2 AND o.customer_phone = $3
          AND o.status <> 'cancelled'
          AND o.created_at > now() - make_interval(hours => $4)
          AND (SELECT array_agg(DISTINCT l.sku::text ORDER BY l.sku::text) FROM order_lines l WHERE l.order_id = o.id) = $5::text[]`,
      [org, order.id, phone, s.rules.duplicateOrder.hours, skus],
    );

    const tier = pincodeTier(pin, pinRow ? { city: pinRow.city, state: pinRow.state } : undefined);
    const rto = pincodeRtoRate(
      { shipments: history?.shipments ?? 0, rtos: history?.rtos ?? 0 },
      tier,
      s.pincodeTierRtoDefaults,
    );
    return {
      tier,
      features: {
        paymentMode: order.paymentMode === 'cod' ? ('cod' as const) : ('prepaid' as const),
        orderValuePaise: order.totalPaise,
        pincodeRtoRatePercent: Math.round(rto.percent * 10) / 10,
        pincodeRtoSource: rto.source,
        customerDeliveredOrders: counts?.delivered ?? 0,
        customerRecentRtos: counts?.rtos ?? 0,
        addressQuality: addressQuality(
          {
            line1: address.line1,
            line2: address.line2,
            landmark: address.landmark,
            city: address.city,
            state: address.state,
            pincode: pin,
          },
          pinRow ? { city: pinRow.city, state: pinRow.state } : null,
        ),
        // Marketplaces may withhold the buyer's phone (§14 `masked_by_platform`): not a risk signal.
        phoneValid:
          isValidIndianMobile(phone) ||
          (order.channelRaw as { maskedByPlatform?: boolean } | null)?.maskedByPlatform === true,
        phoneBlocklisted: customer?.blocked === true,
        duplicateOrders: dup?.n ?? 0,
        billingState: billing?.state ?? null,
        shippingState: address.state ?? null,
      },
    };
  }
}
