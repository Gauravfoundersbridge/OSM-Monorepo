import { CODE128_PATTERNS, code128Svg, code128Widths, encodeCode128B } from './code128';

describe('Code 128 set B', () => {
  it('has 107 patterns of 11 modules (stop has 13)', () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    CODE128_PATTERNS.forEach((p, i) => {
      const sum = [...p].map(Number).reduce((a, b) => a + b, 0);
      expect([i, sum]).toEqual([i, i === 106 ? 13 : 11]);
    });
  });

  it('computes the mod-103 checksum', () => {
    // 104 + 48·1 + 42·2 + 42·3 + 17·4 + 18·5 + 19·6 + 35·7 = 879; 879 mod 103 = 55
    expect(encodeCode128B('PJJ123C')).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
  });

  it('produces bar/space widths and an SVG for a bin code', () => {
    const widths = code128Widths('A-01-01-A-1');
    expect(widths.reduce((a, b) => a + b, 0)).toBe(11 * 13 + 13);
    expect(code128Svg('A-01-01-A-1')).toContain('aria-label="A-01-01-A-1"');
  });
});
