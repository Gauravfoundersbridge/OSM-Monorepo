import { describe, expect, it } from 'vitest';
import {
  lineSplitter,
  parseScaleLine,
  parseWeightMeasurement,
  protocolOf,
  settledWeight,
} from './scale';

describe('scale parsers (P8-FL-01)', () => {
  it('maps the configured protocol name onto a parser', () => {
    expect(protocolOf('Essae DS-852')).toBe('essae');
    expect(protocolOf('phoenix')).toBe('phoenix');
    expect(protocolOf('Mettler Toledo MT-SICS')).toBe('mettler');
    expect(protocolOf(null)).toBe('generic');
  });

  it('reads generic ASCII lines in kg, g and lb, and marks motion as unstable', () => {
    expect(parseScaleLine('  1.234 kg\r', 'generic')).toEqual({ weightG: 1234, stable: true });
    expect(parseScaleLine('+00850 g', 'generic')).toEqual({ weightG: 850, stable: true });
    expect(parseScaleLine('2.000 lb', 'generic')).toEqual({ weightG: 907.2, stable: true });
    expect(parseScaleLine('0.512', 'generic', 'kg')).toEqual({ weightG: 512, stable: true });
    expect(parseScaleLine('US 1.230 kg', 'generic')).toEqual({ weightG: 1230, stable: false });
    expect(parseScaleLine('1.230 kg ?', 'generic')!.stable).toBe(false);
    expect(parseScaleLine('ready', 'generic')).toBeNull();
    expect(parseScaleLine('', 'generic')).toBeNull();
  });

  it('reads Essae ST / US frames and ignores overload', () => {
    expect(parseScaleLine('ST,GS,+001.234kg', 'essae')).toEqual({ weightG: 1234, stable: true });
    expect(parseScaleLine('US,NT,+001.230kg', 'essae')).toEqual({ weightG: 1230, stable: false });
    expect(parseScaleLine('OL,GS,+999.999kg', 'essae')).toBeNull();
    expect(parseScaleLine('+000.450 kg', 'essae')).toEqual({ weightG: 450, stable: true });
  });

  it('reads Phoenix S / U / M prefixes', () => {
    expect(parseScaleLine('S +   2.500 kg', 'phoenix')).toEqual({ weightG: 2500, stable: true });
    expect(parseScaleLine('M +   2.480 kg', 'phoenix')!.stable).toBe(false);
  });

  it('reads Mettler Toledo MT-SICS S S / S D and ignores status replies', () => {
    expect(parseScaleLine('S S      1.234 kg', 'mettler')).toEqual({ weightG: 1234, stable: true });
    expect(parseScaleLine('S D      1.230 kg', 'mettler')).toEqual({
      weightG: 1230,
      stable: false,
    });
    expect(parseScaleLine('S S    850.0 g', 'mettler')).toEqual({ weightG: 850, stable: true });
    expect(parseScaleLine('S I', 'mettler')).toBeNull();
    expect(parseScaleLine('S +', 'mettler')).toBeNull();
  });

  it('settles only on consecutive stable readings and ignores unstable ones', () => {
    const r = (weightG: number, stable = true) => ({ weightG, stable });
    expect(settledWeight([r(1200, false), r(1230), r(1231), r(1200, false), r(1232)])).toBeNull();
    expect(settledWeight([r(1200, false), r(1230), r(1231), r(1232)])).toBe(1232);
    expect(settledWeight([r(1230), r(1260), r(1261), r(1262)])).toBe(1262);
    expect(settledWeight([r(0), r(0), r(0)])).toBeNull();
    expect(settledWeight([null, r(5, false)])).toBeNull();
  });

  it('splits a byte stream into lines across chunks', () => {
    const lines: string[] = [];
    const split = lineSplitter((l) => lines.push(l));
    split(new TextEncoder().encode('ST,GS,+001.2'));
    split('34kg\r\nST,GS,+001.235kg\r');
    split('\n');
    expect(lines).toEqual(['ST,GS,+001.234kg', 'ST,GS,+001.235kg']);
  });

  it('reads the Bluetooth Weight Measurement characteristic', () => {
    const view = new DataView(new Uint8Array([0x00, 0xf6, 0x00]).buffer); // 246 × 5 g
    expect(parseWeightMeasurement(view)).toEqual({ weightG: 1230, stable: true });
    const lb = new DataView(new Uint8Array([0x01, 0xc8, 0x00]).buffer); // 200 × 0.01 lb
    expect(parseWeightMeasurement(lb)!.weightG).toBeCloseTo(907.2, 1);
  });
});
