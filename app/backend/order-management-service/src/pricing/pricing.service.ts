import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  chargeableWeightG,
  computeExpectedValues,
  declaredWeightG,
  ExpectedLine,
  ExpectedTotals,
  FeeRule,
  PaymentMethod,
} from '@oms/oms-domain';
import { DataSource, EntityManager } from 'typeorm';
import { BoxPreset, ChannelFeeRule } from '../box-presets/box-presets.entities';
import { Order } from '../orders/entities/order.entity';
import { OrderLine } from '../orders/entities/order-line.entity';
import { OrderSettingsService } from '../settings/order-settings.service';
import { ShippingQuote, ShippingRatesService } from '../shipping/shipping-rates.service';
import { isMarketplaceChannel } from '../tracking/notifications/notification-policy';

/** `GET /v1/orders/:id/expected-values` (§10 expected values, §5.2 expected values block). */
export interface ExpectedValuesView {
  ruleVersion: string;
  computedAt: string;
  basis: { courierName: string | null; chargeableWeightG: number; boxPresetName: string | null };
  netPricePaise: number;
  lines: ExpectedLine[];
  totals: ExpectedTotals;
}

const METHODS: readonly PaymentMethod[] = ['upi', 'card', 'wallet', 'netbanking', 'emi'];

/** Payment method for the gateway fee: COD → none; prepaid → channel's method, else UPI. */
export function paymentMethodFor(order: Pick<Order, 'paymentMode' | 'channelRaw'>): PaymentMethod {
  if (order.paymentMode === 'cod') return 'cod';
  const raw = order.channelRaw?.paymentMethod;
  return typeof raw === 'string' && (METHODS as readonly string[]).includes(raw.toLowerCase())
    ? (raw.toLowerCase() as PaymentMethod)
    : 'upi';
}

/** Default box: the settings' preset, else the preset marked default, else none. */
export function pickBoxPreset(
  presets: BoxPreset[],
  settingsDefaultId: string | null,
): BoxPreset | null {
  return (
    (settingsDefaultId ? presets.find((p) => p.id === settingsDefaultId) : undefined) ??
    presets.find((p) => p.isDefault) ??
    null
  );
}

/** The quote for the allocated courier, else the cheapest serviceable one. */
export function pickQuote(
  quotes: ShippingQuote[],
  courierAccountId: string | null,
): ShippingQuote | null {
  const ok = quotes.filter((q) => q.serviceable && q.totalPaise !== null);
  if (courierAccountId) {
    const chosen = ok.find((q) => q.courierAccountId === courierAccountId);
    if (chosen) return chosen;
  }
  return [...ok].sort((a, b) => (a.totalPaise ?? 0) - (b.totalPaise ?? 0))[0] ?? null;
}

const mmToCm = (mm: number) => Math.max(1, Math.ceil(mm / 10));

/**
 * Expected values per order line (Build Spec 1 §10 table, §9 `order_lines.expected_*`; design
 * note 10). Gathers the inputs (rate quote, box preset, fee rules, SKU cost, pricing settings) and
 * stores the pure domain result. Missing data degrades to zero costs; it never fails the order.
 */
@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly settings: OrderSettingsService,
    private readonly rates: ShippingRatesService,
  ) {}

  async get(organisationId: string, orderId: string): Promise<ExpectedValuesView> {
    const [row] = await this.dataSource.query<{ expected_values: ExpectedValuesView | null }[]>(
      `SELECT expected_values FROM orders WHERE id = $1 AND organisation_id = $2`,
      [orderId, organisationId],
    );
    if (!row) throw new NotFoundException(`Order ${orderId} not found`);
    return row.expected_values ?? this.recompute(organisationId, orderId);
  }

  /** Recomputes and stores. Safe inside or outside a transaction (`manager` optional). */
  async recompute(
    organisationId: string,
    orderId: string,
    manager?: EntityManager,
  ): Promise<ExpectedValuesView> {
    const m = manager ?? this.dataSource.manager;
    const order = await m.findOne(Order, {
      where: { id: orderId, organisationId },
      relations: { lines: true },
      order: { lines: { lineNo: 'ASC' } },
    });
    if (!order) throw new NotFoundException(`Order ${orderId} not found`);

    const settings = await this.settings.get(organisationId);
    const lines = order.lines;
    const skuCodes = [...new Set(lines.map((l) => l.sku))];
    const [skus, presets, allocation] = await Promise.all([
      skuCodes.length
        ? m.query<
            {
              code: string;
              cost_paise: string | null;
              category: string | null;
              weight_g: number | null;
            }[]
          >(
            `SELECT code, cost_paise, category, weight_g FROM skus WHERE organisation_id = $1 AND code = ANY($2)`,
            [organisationId, skuCodes],
          )
        : Promise.resolve([]),
      m.find(BoxPreset, { where: { organisationId } }),
      m
        .query<{ location_id: string; courier_account_id: string | null }[]>(
          `SELECT location_id, courier_account_id FROM allocations
           WHERE organisation_id = $1 AND order_id = $2 AND status = 'active'
           ORDER BY decided_at DESC LIMIT 1`,
          [organisationId, orderId],
        )
        .then((rows) => rows[0] ?? null),
    ]);
    const skuBy = new Map(skus.map((s) => [s.code, s]));
    const marketplace = isMarketplaceChannel(order.channel);
    const feeRules: FeeRule[] = marketplace
      ? (
          await m.find(ChannelFeeRule, {
            where: { organisationId, channel: order.channel },
            order: { priority: 'ASC' },
          })
        ).map((r) => ({
          category: r.category,
          minPricePaise: r.minPricePaise,
          maxPricePaise: r.maxPricePaise,
          commissionPercent: Number(r.commissionPercent),
          fixedFeePaise: r.fixedFeePaise,
        }))
      : [];

    const box = pickBoxPreset(presets, settings.packaging.defaultBoxPresetId);
    const qty = (l: OrderLine) => Math.max(0, l.qtyOrdered - (l.qtyCancelled ?? 0));
    const declared = declaredWeightG(
      lines.map((l) => ({ qty: qty(l), weightG: l.weightG ?? skuBy.get(l.sku)?.weight_g ?? null })),
      box?.tareG ?? 0,
    );
    const dims = box
      ? {
          lengthCm: mmToCm(box.lengthMm),
          widthCm: mmToCm(box.widthMm),
          heightCm: mmToCm(box.heightMm),
        }
      : null;
    const chargeable = chargeableWeightG(declared, dims, settings.packaging.volumetricDivisor);

    const quote = await this.quote(organisationId, order, allocation, chargeable, dims);
    const shipping = quote?.totalPaise ?? 0;
    const pricing = settings.pricing;
    const returnProbability =
      pricing.returnProbabilityPercent.byChannel[order.channel] ??
      pricing.returnProbabilityPercent.default;

    const result = computeExpectedValues({
      lines: lines.map((l) => ({
        lineId: l.id,
        lineNo: l.lineNo,
        sku: l.sku,
        qty: qty(l),
        unitPricePaise: l.unitPricePaise,
        discountPaise: l.discountPaise,
        taxPaise: l.taxPaise,
        category: skuBy.get(l.sku)?.category ?? null,
        unitCostPaise: Number(skuBy.get(l.sku)?.cost_paise ?? 0),
      })),
      paymentMethod: paymentMethodFor(order),
      isMarketplace: marketplace,
      feeRules,
      gatewayMdrPercent: pricing.gatewayMdrPercent,
      gstOnFeesPercent: pricing.gstOnFeesPercent,
      shippingPaise: shipping,
      packagingPaise: box?.costPaise ?? 0,
      returnProbabilityPercent: returnProbability,
      returnCostPerOrderPaise:
        (quote ? (quote.reversePaise ?? quote.totalPaise ?? 0) : 0) + pricing.returnHandlingPaise,
    });

    const view: ExpectedValuesView = {
      ruleVersion: result.ruleVersion,
      computedAt: new Date().toISOString(),
      basis: {
        courierName: quote?.label ?? null,
        chargeableWeightG: chargeable,
        boxPresetName: box?.name ?? null,
      },
      netPricePaise: result.netPricePaise,
      lines: result.lines,
      totals: result.totals,
    };

    for (const line of result.lines)
      await m.update(
        OrderLine,
        { id: line.lineId },
        {
          expectedPlatformFeePaise: line.platformFeePaise,
          expectedGatewayFeePaise: line.gatewayFeePaise,
          expectedShippingPaise: line.shippingPaise,
          expectedPackagingPaise: line.packagingPaise,
          expectedReturnCostPaise: line.returnCostPaise,
          expectedTaxPaise: line.taxPaise,
          expectedCogsPaise: line.cogsPaise,
          expectedMarginPaise: line.marginPaise,
          expectedRuleVersion: result.ruleVersion,
        },
      );
    // Raw update: expected values are derived data and must not bump the order's edit version.
    await m.query(
      `UPDATE orders SET expected_margin_paise = $3, expected_rule_version = $4, expected_values = $5
       WHERE id = $1 AND organisation_id = $2`,
      [
        orderId,
        organisationId,
        result.totals.marginPaise,
        result.ruleVersion,
        JSON.stringify(view),
      ],
    );
    return view;
  }

  private async quote(
    organisationId: string,
    order: Order,
    allocation: { location_id: string; courier_account_id: string | null } | null,
    weightG: number,
    dims: { lengthCm: number; widthCm: number; heightCm: number } | null,
  ): Promise<ShippingQuote | null> {
    const toPincode = String(order.shippingAddress?.pincode ?? '');
    if (!/^[1-9]\d{5}$/.test(toPincode)) return null;
    try {
      const locationId =
        allocation?.location_id ??
        order.shipFromLocationId ??
        (await this.defaultLocation(organisationId));
      if (!locationId) return null;
      const cod = order.paymentMode === 'cod';
      const result = await this.rates.rates(organisationId, {
        shipFromLocationId: locationId,
        toPincode,
        weightG,
        ...(dims ?? {}),
        paymentMode: cod ? 'cod' : 'prepaid',
        ...(cod ? { codAmountPaise: order.codToCollectPaise || order.totalPaise } : {}),
      });
      return pickQuote(result.quotes, allocation?.courier_account_id ?? null);
    } catch (error) {
      this.logger.warn(`No shipping quote for order ${order.id}: ${(error as Error).message}`);
      return null;
    }
  }

  private async defaultLocation(organisationId: string): Promise<string | null> {
    const [row] = await this.dataSource.query<{ id: string }[]>(
      `SELECT id FROM locations WHERE organisation_id = $1 AND is_active
       ORDER BY is_default DESC, priority ASC, created_at ASC LIMIT 1`,
      [organisationId],
    );
    return row?.id ?? null;
  }
}
