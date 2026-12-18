import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

/**
 * Payment gateway refunds (Build Spec 1 §7.4 `initiateRefund`). The platform has no live gateway
 * yet (Razorpay / Cashfree / PayU is the client's choice), so only the sandbox adapter exists; a
 * real adapter implements this interface and registers under the gateway code stored on the order.
 */
export interface InitiateRefundInput {
  refundNo: string;
  gatewayPaymentId: string | null;
  amountPaise: number;
  orderNo: string;
}

export type InitiateRefundResult =
  | { ok: true; gatewayRefundId: string; status: 'completed' | 'processing' }
  | { ok: false; error: string };

export interface PaymentGatewayAdapter {
  readonly code: string;
  initiateRefund(input: InitiateRefundInput): Promise<InitiateRefundResult>;
}

/** Completes every refund at once with a fake id; refuses amounts ending in 13 paise (test hook). */
export class SandboxGatewayAdapter implements PaymentGatewayAdapter {
  readonly code = 'sandbox';

  async initiateRefund(input: InitiateRefundInput): Promise<InitiateRefundResult> {
    if (input.amountPaise % 100 === 13)
      return { ok: false, error: 'Sandbox gateway declined the refund (test amount).' };
    return {
      ok: true,
      gatewayRefundId: `rfnd_sbx_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
      status: 'completed',
    };
  }
}

@Injectable()
export class PaymentGatewayRegistry {
  private readonly adapters = new Map<string, PaymentGatewayAdapter>();

  constructor() {
    this.register(new SandboxGatewayAdapter());
  }

  register(adapter: PaymentGatewayAdapter): void {
    this.adapters.set(adapter.code, adapter);
  }

  /** Unknown or missing gateway falls back to the sandbox until real adapters exist. */
  get(code: string | null | undefined): PaymentGatewayAdapter {
    return this.adapters.get(code ?? '') ?? this.adapters.get('sandbox')!;
  }
}
