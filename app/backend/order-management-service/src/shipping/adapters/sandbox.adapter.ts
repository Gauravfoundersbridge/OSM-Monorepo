import { randomInt } from 'node:crypto';
import type { CourierAccount } from '../../couriers/courier-account.entity';
import {
  CourierAdapter,
  CreateShipmentRequest,
  CreateShipmentResult,
  NdrActionInput,
  NdrActionResult,
  RawCourierScan,
} from './courier-adapter';
import { parseDelhiveryPush } from './delhivery.adapter';

/** AWB shape per provider, so sandbox labels look like the courier's own. */
const AWB_FORMAT: Record<string, { prefix: string; digits: number }> = {
  delhivery: { prefix: '1490', digits: 13 },
  bluedart: { prefix: '7', digits: 11 },
  xpressbees: { prefix: '1424', digits: 14 },
  ecom_express: { prefix: '3', digits: 10 },
  dtdc: { prefix: 'D', digits: 9 },
  shadowfax: { prefix: 'SF', digits: 12 },
  ekart: { prefix: 'FMPC', digits: 14 },
  shiprocket: { prefix: '1910', digits: 13 },
};

function randomDigits(n: number): string {
  let s = '';
  for (let i = 0; i < n; i++) s += String(randomInt(0, 10));
  return s;
}

export function sandboxAwb(provider: string): string {
  const format = AWB_FORMAT[provider] ?? { prefix: '9', digits: 12 };
  const numericLength = format.digits - (/^\d+$/.test(format.prefix) ? format.prefix.length : 0);
  return `${format.prefix}${randomDigits(Math.max(6, numericLength))}`;
}

/** Delhivery-style sort code: destination city code / hub code. */
export function sandboxRoutingCode(city: string, pincode: string): string {
  const cityCode = (city.replace(/[^A-Za-z]/g, '').slice(0, 3) || 'XXX').toUpperCase();
  const hub = ['NSZ', 'HUB', 'DPC', 'CRT', 'MTH'][Number(pincode.slice(-1)) % 5];
  return `${cityCode}/${hub}`;
}

/**
 * Sandbox courier: answers like the courier API without calling it (accounts without credentials,
 * or `COURIER_SANDBOX=true`, the default outside production). Tracking comes from the P4
 * simulator, so `track` returns no scans.
 */
export class SandboxAdapter implements CourierAdapter {
  constructor(readonly provider: string) {}

  async createShipment(
    _account: CourierAccount,
    req: CreateShipmentRequest,
  ): Promise<CreateShipmentResult> {
    if (!/^[1-9]\d{5}$/.test(req.receiver.pincode))
      throw new Error(`Pincode ${req.receiver.pincode} is not valid for ${this.provider}.`);
    const awb = sandboxAwb(this.provider);
    return {
      awb,
      routingCode: sandboxRoutingCode(req.receiver.city, req.receiver.pincode),
      subCourier: null,
      courierLabelPdf: null,
      expectedDeliveryDate: null,
      raw: { sandbox: true, waybill: awb, status: 'Success', refnum: req.shipmentNo },
    };
  }

  async cancelShipment(): Promise<void> {
    return;
  }

  /** Sandbox: every NDR action is accepted at once (dev and demo, design note 07). */
  async submitNdrAction(_account: CourierAccount, input: NdrActionInput): Promise<NdrActionResult> {
    return {
      supported: true,
      accepted: true,
      reference: `SBX-NDR-${input.awb}-${Date.now().toString(36)}`,
      message: null,
      raw: { sandbox: true, action: input.action },
    };
  }

  async createManifest(
    _account: CourierAccount,
    input: { manifestNo: string; awbs: string[] },
  ): Promise<{ courierManifestId: string | null }> {
    return { courierManifestId: `SBX-MF-${input.manifestNo}-${randomDigits(4)}` };
  }

  async requestPickup(): Promise<{ courierPickupId: string; status: 'requested' | 'scheduled' }> {
    return { courierPickupId: `${randomDigits(8)}`, status: 'scheduled' };
  }

  async track(): Promise<RawCourierScan[]> {
    return [];
  }

  parseWebhook(body: unknown): RawCourierScan[] {
    return parseDelhiveryPush(body);
  }
}
