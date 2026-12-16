import { computeTds, NO_HISTORY, TdsInput, tdsDueDate } from './tds-calculator';
import { sectionRule, sectionsOn, TDS_SECTIONS } from './rules/tds-rules';

const tds = (input: Partial<TdsInput>) =>
  computeTds({
    section: '194C',
    date: '2026-12-09',
    deducteeKind: 'company',
    hasPan: true,
    amountPaise: 0,
    ...input,
  });
const history = (yearBasePaise: number, yearUntaxedPaise = yearBasePaise, month = [0, 0]) => ({
  yearBasePaise,
  yearUntaxedPaise,
  monthBasePaise: month[0],
  monthUntaxedPaise: month[1],
});

describe('TDS rule table', () => {
  it('has no overlapping or gapped versions per section', () => {
    const bySection = new Map<string, typeof TDS_SECTIONS>();
    for (const r of TDS_SECTIONS)
      bySection.set(r.section, [...(bySection.get(r.section) ?? []), r]);
    for (const rows of bySection.values()) {
      const sorted = [...rows].sort((a, b) => a.from.localeCompare(b.from));
      for (let i = 1; i < sorted.length; i++) {
        const prevEnd = new Date(`${sorted[i - 1].to}T00:00:00Z`);
        prevEnd.setUTCDate(prevEnd.getUTCDate() + 1);
        expect(prevEnd.toISOString().slice(0, 10)).toBe(sorted[i].from);
      }
      expect(sorted.at(-1)?.to).toBeUndefined();
    }
  });

  it('lists one row per section in force', () => {
    expect(sectionsOn('2026-12-09').map((r) => r.section)).toEqual([
      '194C',
      '194H',
      '194I(a)',
      '194I(b)',
      '194J(a)',
      '194J(b)',
      '194Q',
      '194-O',
    ]);
  });
});

describe('194C contractors', () => {
  it('1% for individuals, 2% for others, once one bill crosses ₹30,000', () => {
    expect(tds({ amountPaise: 30_000_00 }).reason).toBe('below_threshold');
    expect(tds({ amountPaise: 40_000_00 }).tdsPaise).toBe(800_00);
    expect(tds({ amountPaise: 40_000_00, deducteeKind: 'individual_huf' }).tdsPaise).toBe(400_00);
  });

  it('when the year crosses ₹1 lakh, deducts on the earlier untaxed bills too', () => {
    const r = tds({ amountPaise: 25_000_00, history: history(80_000_00) });
    expect(r).toMatchObject({
      taxableBasePaise: 1_05_000_00,
      catchUpPaise: 80_000_00,
      tdsPaise: 2_100_00,
    });
    // afterwards only the new bill (earlier ones already taxed)
    expect(tds({ amountPaise: 10_000_00, history: history(1_05_000_00, 0) }).tdsPaise).toBe(200_00);
  });
});

describe('194H commission', () => {
  it('5% then 2% from Oct 2024; limit ₹15,000, then ₹20,000 from Apr 2025', () => {
    expect(tds({ section: '194H', date: '2024-09-30', amountPaise: 16_000_00 }).tdsPaise).toBe(
      800_00,
    );
    expect(tds({ section: '194H', date: '2024-10-01', amountPaise: 16_000_00 }).tdsPaise).toBe(
      320_00,
    );
    expect(tds({ section: '194H', date: '2025-04-01', amountPaise: 16_000_00 }).reason).toBe(
      'below_threshold',
    );
    expect(tds({ section: '194H', amountPaise: 21_000_00 }).tdsPaise).toBe(420_00);
  });
});

describe('194J professional and technical fees', () => {
  it('10% professional, 2% technical; ₹30,000 until Mar 2025, ₹50,000 after', () => {
    expect(tds({ section: '194J(b)', date: '2025-03-31', amountPaise: 40_000_00 }).tdsPaise).toBe(
      4_000_00,
    );
    expect(tds({ section: '194J(b)', amountPaise: 40_000_00 }).reason).toBe('below_threshold');
    expect(
      tds({ section: '194J(b)', amountPaise: 20_000_00, history: history(40_000_00) }).tdsPaise,
    ).toBe(6_000_00);
    expect(tds({ section: '194J(a)', amountPaise: 60_000_00 }).tdsPaise).toBe(1_200_00);
  });
});

describe('194I rent', () => {
  it('₹2.4 lakh a year until Mar 2025; ₹50,000 a month from Apr 2025', () => {
    expect(
      tds({
        section: '194I(b)',
        date: '2025-03-01',
        amountPaise: 45_000_00,
        history: history(2_00_000_00),
      }).tdsPaise,
    ).toBe(24_500_00);
    expect(
      tds({ section: '194I(b)', amountPaise: 45_000_00, history: history(4_00_000_00) }).reason,
    ).toBe('below_threshold');
    expect(tds({ section: '194I(b)', amountPaise: 60_000_00 }).tdsPaise).toBe(6_000_00);
    expect(
      tds({
        section: '194I(a)',
        amountPaise: 30_000_00,
        history: history(0, 0, [30_000_00, 30_000_00]),
      }).tdsPaise,
    ).toBe(1_200_00);
  });
});

describe('194Q purchase of goods', () => {
  it('0.1% only on the part above ₹50 lakh a year', () => {
    expect(
      tds({ section: '194Q', amountPaise: 10_00_000_00, history: history(45_00_000_00) }),
    ).toMatchObject({ taxableBasePaise: 5_00_000_00, tdsPaise: 500_00 });
    expect(
      tds({ section: '194Q', amountPaise: 10_00_000_00, history: history(60_00_000_00) }).tdsPaise,
    ).toBe(1_000_00);
    expect(
      tds({
        section: '194Q',
        amountPaise: 1_00_000_00,
        hasPan: false,
        history: history(60_00_000_00),
      }).tdsPaise,
    ).toBe(5_000_00);
  });
});

describe('194-O e-commerce operator', () => {
  it('1% until Sep 2024, 0.1% after; ₹5 lakh limit only for individuals with PAN', () => {
    expect(tds({ section: '194-O', date: '2024-09-30', amountPaise: 1_00_000_00 }).tdsPaise).toBe(
      1_000_00,
    );
    expect(tds({ section: '194-O', amountPaise: 1_00_000_00 }).tdsPaise).toBe(100_00);
    expect(
      tds({ section: '194-O', amountPaise: 1_00_000_00, deducteeKind: 'individual_huf' }).reason,
    ).toBe('below_threshold');
  });
});

describe('higher rates and certificates', () => {
  it('no PAN: at least 20% (s.206AA)', () => {
    expect(tds({ section: '194J(b)', amountPaise: 60_000_00, hasPan: false })).toMatchObject({
      rateBp: 2000,
      tdsPaise: 12_000_00,
      reason: 'no_pan',
    });
  });

  it('non-filer (s.206AB): twice the rate or 5% until Mar 2025, not after', () => {
    expect(tds({ date: '2025-03-01', amountPaise: 40_000_00, nonFiler: true })).toMatchObject({
      rateBp: 500,
      reason: 'non_filer_206ab',
    });
    expect(tds({ amountPaise: 40_000_00, nonFiler: true }).rateBp).toBe(200);
  });

  it('lower deduction certificate (s.197) up to its limit, the rest at the normal rate', () => {
    const r = tds({
      section: '194J(b)',
      amountPaise: 1_00_000_00,
      certificate: { rateBp: 200, remainingPaise: 60_000_00 },
    });
    expect(r).toMatchObject({
      reason: 'lower_certificate',
      certificateBasePaise: 60_000_00,
      tdsPaise: 1_200_00 + 4_000_00,
    });
  });

  it('rounds TDS to the rupee and says when a section is not in force', () => {
    expect(tds({ amountPaise: 33_333_33 }).tdsPaise).toBe(667_00);
    expect(tds({ section: '194-O', date: '2020-09-30', amountPaise: 100 }).reason).toBe(
      'section_not_in_force',
    );
    expect(sectionRule('194X', '2026-12-09')).toBeUndefined();
  });
});

describe('due dates', () => {
  it('7th of next month; March by 30 April', () => {
    expect([tdsDueDate('2026-12-09'), tdsDueDate('2027-03-31'), tdsDueDate('2026-04-30')]).toEqual([
      '2027-01-07',
      '2027-04-30',
      '2026-05-07',
    ]);
    expect(NO_HISTORY.yearBasePaise).toBe(0);
  });
});
