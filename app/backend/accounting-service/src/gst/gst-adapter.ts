import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BusinessRuleException } from '../common/books-errors';
import { AppConfig } from '../config/config';
import { irnFor, validUntil } from './einvoice-rules';

/**
 * The one door to a GST Suvidha Provider (Spec 3 §14 `GstAdapter`). No GSP is chosen yet
 * (lead decision 16 Dec: files now, GSP later), so:
 *  - `none` (default): every call is refused with what to do instead — download the JSON
 *    for the government's bulk tool and record the IRN or e-way bill number by hand;
 *  - `mock` (demos and tests only, refused in production): returns TEST numbers that look
 *    real but are marked as tests everywhere they are shown.
 * A real GSP (ClearTax, Masters India, IRIS…) is a third implementation of these calls.
 */
export interface IrnResult {
  irn: string;
  ackNo: string;
  ackDate: Date;
  signedQr: string;
  signedInvoice: string;
  requestId: string;
}

export interface EwbResult {
  ewbNo: string;
  ewbDate: Date;
  validUntil: Date | null;
  requestId: string;
}

export interface GstAdapterCall {
  sellerGstin: string;
  fy: string;
}

@Injectable()
export class GstAdapter {
  constructor(private readonly config: ConfigService) {}

  get mode(): 'none' | 'mock' {
    return this.config.get<AppConfig>('app')?.booksGspMode ?? 'none';
  }

  /** "test" numbers in mock mode, "gsp" once a provider is connected. */
  get source(): 'test' | 'gsp' {
    return 'test';
  }

  private refuse(what: string): never {
    throw new BusinessRuleException(
      'gsp.not_connected',
      `No GST Suvidha Provider is connected, so Books cannot ${what} directly. Download the JSON, upload it in the government's bulk tool, and record the number it gives you here.`,
    );
  }

  async generateIrn(call: GstAdapterCall, payload: Record<string, unknown>): Promise<IrnResult> {
    if (this.mode !== 'mock') this.refuse('generate an IRN');
    const doc = payload.DocDtls as { Typ: 'INV' | 'CRN'; No: string };
    const irn = irnFor(call.sellerGstin, call.fy, doc.Typ, doc.No);
    const ackNo = '1126' + String(parseInt(irn.slice(0, 12), 16) % 1e11).padStart(11, '0');
    // A signed QR is a JWT; the test one carries the same fields, signed by nobody.
    const body = Buffer.from(
      JSON.stringify({
        data: {
          SellerGstin: call.sellerGstin,
          DocNo: doc.No,
          DocTyp: doc.Typ,
          Irn: irn,
          TEST: 'NOT VALID',
        },
      }),
    ).toString('base64url');
    return {
      irn,
      ackNo,
      ackDate: new Date(),
      signedQr: `TEST.${body}.UNSIGNED`,
      signedInvoice: `TEST.${Buffer.from(JSON.stringify(payload)).toString('base64url').slice(0, 200)}.UNSIGNED`,
      requestId: randomUUID(),
    };
  }

  /** The stand-in only checks the mode; a real GSP sends these values. */
  private mockOnly(what: string, ...request: unknown[]): void {
    if (this.mode !== 'mock') this.refuse(what);
    void request;
  }

  async cancelIrn(
    call: GstAdapterCall,
    irn: string,
    reasonCode: number,
    remarks: string,
  ): Promise<{ cancelledAt: Date }> {
    this.mockOnly('cancel an IRN', call, irn, reasonCode, remarks);
    return { cancelledAt: new Date() };
  }

  async generateEwb(call: GstAdapterCall, payload: Record<string, unknown>): Promise<EwbResult> {
    this.mockOnly('generate an e-way bill', call);
    const bill = (payload.billLists as Array<Record<string, unknown>>)[0];
    const digest = createHash('sha256')
      .update(JSON.stringify(bill) + Date.now())
      .digest();
    const ewbNo =
      '1' + String(digest.readUInt32BE(0) % 1_000_000_00).padStart(8, '0') + '9'.repeat(3);
    const now = new Date();
    const hasPartB = !!bill.vehicleNo || bill.transMode !== '1';
    return {
      ewbNo: ewbNo.slice(0, 12),
      ewbDate: now,
      validUntil: hasPartB
        ? validUntil(now, Number(bill.transDistance), bill.vehicleType === 'O' ? 'odc' : 'regular')
        : null,
      requestId: randomUUID(),
    };
  }

  async updatePartB(call: GstAdapterCall, ewbNo: string): Promise<{ at: Date }> {
    this.mockOnly('update an e-way bill', call, ewbNo);
    return { at: new Date() };
  }

  async extendEwb(call: GstAdapterCall, ewbNo: string): Promise<{ at: Date }> {
    this.mockOnly('extend an e-way bill', call, ewbNo);
    return { at: new Date() };
  }

  async cancelEwb(call: GstAdapterCall, ewbNo: string): Promise<{ at: Date }> {
    this.mockOnly('cancel an e-way bill', call, ewbNo);
    return { at: new Date() };
  }
}
