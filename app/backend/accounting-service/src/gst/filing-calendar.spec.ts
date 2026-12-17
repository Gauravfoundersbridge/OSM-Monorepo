import {
  daysLate,
  form26qDue,
  gstr1Due,
  gstr3bDue,
  lateFeeEstimate,
  monthsUpTo,
  tdsPaymentDue,
} from './filing-calendar';

describe('filing calendar', () => {
  it('gives GSTR-1 and GSTR-3B due dates, monthly and quarterly', () => {
    expect(gstr1Due('2026-11', 'monthly')).toBe('2026-12-11');
    expect(gstr1Due('2026-12', 'quarterly')).toBe('2027-01-13');
    expect(gstr3bDue('2026-12', 'monthly', '27')).toBe('2027-01-20');
    expect(gstr3bDue('2026-12', 'quarterly', '27')).toBe('2027-01-22');
    expect(gstr3bDue('2026-12', 'quarterly', '07')).toBe('2027-01-24');
  });

  it('gives TDS payment and 26Q due dates', () => {
    expect(tdsPaymentDue('2026-11')).toBe('2026-12-07');
    expect(tdsPaymentDue('2027-03')).toBe('2027-04-30');
    expect(form26qDue('2026-27', 1)).toBe('2026-07-31');
    expect(form26qDue('2026-27', 3)).toBe('2027-01-31');
    expect(form26qDue('2026-27', 4)).toBe('2027-05-31');
  });

  it('counts days late and estimates the GSTR-3B late fee', () => {
    expect(daysLate('2026-12-20', '2026-12-25', '2027-01-10')).toBe(5);
    expect(daysLate('2026-12-20', null, '2026-12-19')).toBe(0);
    expect(lateFeeEstimate(5, false)).toEqual({ cgstPaise: 125_00, sgstPaise: 125_00 });
    expect(lateFeeEstimate(5, true)).toEqual({ cgstPaise: 50_00, sgstPaise: 50_00 });
    // Capped: ₹5,000 (₹10,000 above ₹5 crore turnover); ₹500 for a nil return.
    expect(lateFeeEstimate(210, false)).toEqual({ cgstPaise: 2_500_00, sgstPaise: 2_500_00 });
    expect(lateFeeEstimate(210, false, true)).toEqual({ cgstPaise: 5_000_00, sgstPaise: 5_000_00 });
    expect(lateFeeEstimate(60, true)).toEqual({ cgstPaise: 250_00, sgstPaise: 250_00 });
  });

  it('lists the months of the financial year so far', () => {
    expect(monthsUpTo('2026-06')).toEqual(['2026-04', '2026-05', '2026-06']);
    expect(monthsUpTo('2027-01')).toHaveLength(10);
  });
});
