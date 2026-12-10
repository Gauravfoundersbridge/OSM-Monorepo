import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { calculateRate, describePincode, PincodeInfo, resolveZone } from '@oms/oms-domain';
import { In, Repository } from 'typeorm';
import { CourierAccount } from '../couriers/courier-account.entity';
import { CourierAccountsService } from '../couriers/courier-accounts.service';
import { Location } from '../master-data/entities/location.entity';
import { Pincode } from '../master-data/entities/pincode.entity';
import { EffectiveRateCard, RateCardsService } from '../rate-cards/rate-cards.service';
import { ServiceabilityService } from '../serviceability/serviceability.service';
import { ShippingRatesDto } from './dto/shipping-rates.dto';

export interface ShippingQuote {
  courierAccountId: string;
  label: string;
  provider: string;
  mode: string | null;
  zone: string;
  serviceable: boolean;
  reason?: string;
  preferred: boolean;
  chargeableWeightG: number | null;
  volumetricWeightG: number | null;
  freightPaise: number | null;
  fuelPaise: number | null;
  codFeePaise: number | null;
  gstPaise: number | null;
  totalPaise: number | null;
  rtoPaise: number | null;
  reversePaise: number | null;
  tatDays: number | null;
  rateCardId: string | null;
  rateCardVersion: number | null;
  /** Forward-charge breakdown lines from the calculator (labels are display text). */
  lines: { label: string; paise: number }[];
}

export interface ShippingRatesResult {
  from: { pincode: string; city: string | null; state: string | null };
  to: { pincode: string; city: string | null; state: string | null };
  zoneByAccount: Record<string, string>;
  quotes: ShippingQuote[];
}

type Check = Awaited<ReturnType<ServiceabilityService['check']>>;

/** City/state from the pincode master, else from the pincode prefix (domain fallback). */
function place(info: PincodeInfo): { pincode: string; city: string | null; state: string | null } {
  const d = describePincode(info.pincode, info);
  return { pincode: info.pincode, city: d.city || null, state: d.state || null };
}

const nullsLast = (a: number | null, b: number | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a - b;

/** Serviceable first, then cheapest, then fastest, then label (design note 04 §4). */
export function compareQuotes(a: ShippingQuote, b: ShippingQuote): number {
  return (
    Number(b.serviceable) - Number(a.serviceable) ||
    nullsLast(a.totalPaise, b.totalPaise) ||
    nullsLast(a.tatDays, b.tatDays) ||
    a.label.localeCompare(b.label)
  );
}

/**
 * Rate calculator (P2-06; Build Spec 1 §8.5 "rate calculator", §10 expected shipping cost,
 * ClickPost "rate calculator"): quotes every active courier account of the organisation side by
 * side. Data loading only; zones and charges come from `@oms/oms-domain`. Unserviceable
 * accounts are kept in the answer with `serviceable: false` and a plain reason.
 */
@Injectable()
export class ShippingRatesService {
  constructor(
    private readonly accounts: CourierAccountsService,
    private readonly rateCards: RateCardsService,
    private readonly serviceability: ServiceabilityService,
    @InjectRepository(Location) private readonly locations: Repository<Location>,
    @InjectRepository(Pincode) private readonly pincodes: Repository<Pincode>,
  ) {}

  async rates(organisationId: string, dto: ShippingRatesDto): Promise<ShippingRatesResult> {
    const fromPincode = await this.originPincode(organisationId, dto);
    const [from, to] = await this.describe([fromPincode, dto.toPincode]);
    const accounts = await this.accounts.listActive(organisationId);
    const activeIds = new Set(accounts.map((a) => a.id));
    const cards = await this.rateCards.findEffective(
      organisationId,
      accounts.map((a) => a.id),
    );

    const plans = accounts.flatMap((account) =>
      this.modesFor(account, cards.get(account.id), dto.mode).map((mode) => ({ account, mode })),
    );
    const checks = new Map<string, Check>();
    for (const mode of new Set(plans.map((p) => p.mode ?? '')))
      checks.set(
        mode,
        await this.serviceability.check(organisationId, {
          pincode: dto.toPincode,
          paymentMode: dto.paymentMode,
          mode: mode || undefined,
          reverse: dto.reverse,
          weightG: dto.weightG,
          codAmountPaise: dto.codAmountPaise,
        }),
      );

    const zoneByAccount: Record<string, string> = {};
    const quotes = plans.map(({ account, mode }) => {
      const effective = cards.get(account.id);
      const zone = resolveZone(
        from,
        to,
        effective?.card.zoneScheme === 'custom' ? effective.rules : undefined,
      ).zone;
      zoneByAccount[account.id] = zone;
      const check = checks.get(mode ?? '')?.get(account.id);
      return this.quote(account, mode, zone, effective, check, activeIds, dto);
    });
    quotes.sort(compareQuotes);
    return {
      from: place(from),
      to: place(to),
      zoneByAccount,
      quotes,
    };
  }

  private quote(
    account: CourierAccount,
    mode: string | null,
    zone: string,
    effective: EffectiveRateCard | undefined,
    check: ReturnType<Check['get']>,
    activeIds: Set<string>,
    dto: ShippingRatesDto,
  ): ShippingQuote {
    const base: ShippingQuote = {
      courierAccountId: account.id,
      label: account.label,
      provider: account.provider,
      mode,
      zone,
      serviceable: false,
      preferred: check?.preferred ?? false,
      chargeableWeightG: null,
      volumetricWeightG: null,
      freightPaise: null,
      fuelPaise: null,
      codFeePaise: null,
      gstPaise: null,
      totalPaise: null,
      rtoPaise: null,
      reversePaise: null,
      tatDays: check?.tatDays ?? null,
      rateCardId: effective?.card.id ?? null,
      rateCardVersion: effective?.card.version ?? null,
      lines: [],
    };
    const reasons: string[] = [];
    if (mode && !account.modes.includes(mode as never))
      reasons.push(`This account does not offer ${mode}`);
    if (account.parentAccountId && !activeIds.has(account.parentAccountId))
      reasons.push('Its aggregator account is not active');
    if (dto.paymentMode === 'cod' && !dto.reverse && !account.services.includes('cod'))
      reasons.push('This account does not offer cash on delivery');
    if (dto.reverse && !account.services.includes('reverse'))
      reasons.push('This account does not offer reverse pickups');

    if (!effective) reasons.push('No active rate card');
    else if (mode) {
      const { card, slabs } = effective;
      const result = calculateRate(
        {
          volumetricDivisor: card.volumetricDivisor,
          minChargeableG: card.minChargeableG,
          fuelSurchargePct: card.fuelSurchargePct,
          codFeeFixedPaise: card.codFeeFixedPaise,
          codFeePct: card.codFeePct,
          codFeeRule: card.codFeeRule,
          rtoRule: card.rtoRule,
          rtoFixedPaise: card.rtoFixedPaise,
          reversePickupPaise: card.reversePickupPaise,
          gstPct: card.gstPct,
          slabs,
        },
        {
          zone,
          mode,
          deadWeightG: dto.weightG,
          lengthCm: dto.lengthCm,
          widthCm: dto.widthCm,
          heightCm: dto.heightCm,
          paymentMode: dto.paymentMode,
          codAmountPaise: dto.codAmountPaise,
        },
      );
      if (result.ok) {
        Object.assign(base, {
          chargeableWeightG: result.chargeableWeightG,
          volumetricWeightG: result.volumetricWeightG,
          freightPaise: result.freightPaise,
          fuelPaise: result.fuelPaise,
          codFeePaise: result.codFeePaise,
          gstPaise: result.gstPaise,
          totalPaise: result.totalPaise,
          rtoPaise: result.rtoPaise,
          reversePaise: account.services.includes('reverse') ? result.reversePaise : null,
          tatDays: check?.tatDays ?? result.tatDays,
          lines: result.lines,
        });
      } else reasons.push(result.reason);
    }
    if (!check) reasons.push('No coverage data for this pincode');
    else if (!check.serviceable) reasons.unshift(check.reason ?? 'Not serviceable');

    return reasons.length ? { ...base, reason: reasons[0] } : { ...base, serviceable: true };
  }

  /** Requested mode; else the modes this account prices on its card (or its own modes). */
  private modesFor(
    account: CourierAccount,
    effective: EffectiveRateCard | undefined,
    requested: string | undefined,
  ): (string | null)[] {
    if (requested) return [requested];
    if (!effective) return [null];
    const priced = [...new Set(effective.slabs.map((s) => s.mode))];
    const offered = priced.filter((m) => account.modes.includes(m as never));
    return offered.length ? offered : priced.length ? priced : [null];
  }

  private async originPincode(organisationId: string, dto: ShippingRatesDto): Promise<string> {
    if (dto.fromPincode) return dto.fromPincode;
    if (!dto.shipFromLocationId)
      throw new BadRequestException('Send fromPincode or shipFromLocationId.');
    const location = await this.locations.findOne({
      where: { id: dto.shipFromLocationId, organisationId },
    });
    if (!location) throw new NotFoundException('Ship-from location not found.');
    return location.pincode;
  }

  /** Pincode master facts for both ends; unknown pincodes fall back to prefix rules in the domain. */
  private async describe(pincodes: string[]): Promise<PincodeInfo[]> {
    const rows = await this.pincodes.find({ where: { pincode: In(pincodes) } });
    return pincodes.map((pincode) => {
      const row = rows.find((r) => r.pincode === pincode);
      return row
        ? { pincode, city: row.city, state: row.state, isMetro: row.isMetro }
        : { pincode };
    });
  }
}
