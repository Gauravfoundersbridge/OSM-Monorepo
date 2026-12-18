import * as fs from 'fs';
import * as path from 'path';
import { SHIPMENT_STATUSES } from '@oms/oms-domain';
import {
  parseShadowfaxPush,
  parseShadowfaxTracking,
} from '../../shipping/adapters/shadowfax.adapter';
import { NDR_REASONS } from './ndr-reasons';
import { SHADOWFAX_CODES, SHADOWFAX_PREFIX, mapShadowfax } from './shadowfax';

const json = (name: string) =>
  JSON.parse(
    fs.readFileSync(
      path.join(__dirname, '../../../test/fixtures/couriers/shadowfax', name),
      'utf8',
    ),
  ) as Record<string, unknown>;

describe('Shadowfax status map', () => {
  it.each(Object.entries(SHADOWFAX_CODES))('%s maps to its status', (code, rule) => {
    const mapped = mapShadowfax(`${SHADOWFAX_PREFIX}:${code}`, rule.text);
    expect(mapped.status).toBe(rule.status);
    if (mapped.status !== null) {
      expect(SHIPMENT_STATUSES).toContain(mapped.status);
      expect(mapped.clickpostCode).not.toBeNull();
    }
    if (mapped.status === 'ndr') {
      expect(NDR_REASONS).toContain(mapped.ndrReason);
      if (rule.ndr) expect(mapped.ndrReason).toBe(rule.ndr);
    } else expect(mapped.ndrReason).toBeNull();
  });

  it('covers the forward, NDR, RTO and exception statuses', () => {
    const statuses = new Set(Object.values(SHADOWFAX_CODES).map((r) => r.status));
    for (const s of [
      'label_generated',
      'picked_up',
      'in_transit',
      'out_for_delivery',
      'delivered',
      'ndr',
      'rto_initiated',
      'rto_in_transit',
      'rto_delivered',
      'lost',
      'damaged',
      'cancelled',
    ])
      expect(statuses).toContain(s);
  });

  it('does not count "not attempted" as a delivery attempt', () => {
    expect(mapShadowfax('SFX:na', 'Not attempted')).toMatchObject({
      status: 'ndr',
      ndrReason: 'courier_issue',
      attempt: false,
    });
    expect(mapShadowfax('SFX:nc', null).attempt).toBe(true);
  });

  it('takes the bucket from the remarks for generic NDR ids', () => {
    expect(mapShadowfax('SFX:undelivered', 'Undelivered - customer refused').ndrReason).toBe(
      'refused',
    );
    expect(mapShadowfax('SFX:undelivered', 'Undelivered - incomplete address').ndrReason).toBe(
      'address_issue',
    );
  });

  it('falls back to text rules for unknown ids', () => {
    expect(mapShadowfax('SFX:new_id', 'RTS Delivered').status).toBe('rto_delivered');
    expect(mapShadowfax('SFX:new_id', 'Marked return to seller').status).toBe('rto_initiated');
    expect(mapShadowfax('SFX:new_id', 'Customer not contactable')).toMatchObject({
      status: 'ndr',
      ndrReason: 'customer_not_contactable',
    });
    expect(mapShadowfax('SFX:new_id', 'Unclassified event').status).toBeNull();
  });

  it('maps every scan in the fixtures', () => {
    const scans = [
      ...parseShadowfaxTracking(json('track.json')),
      ...parseShadowfaxPush(json('webhook-ndr.json')),
      ...parseShadowfaxPush(json('webhook-delivered.json')),
      ...parseShadowfaxPush(
        JSON.parse(
          fs.readFileSync(
            path.join(__dirname, '../../../test/fixtures/couriers/shadowfax/webhook-rts.json'),
            'utf8',
          ),
        ),
      ),
    ];
    expect(scans.map((s) => mapShadowfax(s.code, s.text).status)).toEqual([
      'label_generated',
      'picked_up',
      'in_transit',
      'out_for_delivery',
      'ndr',
      'ndr',
      'delivered',
      'rto_initiated',
      'rto_delivered',
    ]);
    expect(mapShadowfax(scans[5].code, scans[5].text).ndrReason).toBe('future_delivery');
  });
});
