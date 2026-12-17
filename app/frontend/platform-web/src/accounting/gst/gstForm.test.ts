import { describe, expect, it } from 'vitest';
import { parseRupees } from '../../shared/format';
import {
  calendarTone,
  fyOf,
  fyOptions,
  headsFromInputs,
  lastMonth,
  mailtoLink,
  periodLabel,
  periodOptions,
  quarterEnd,
  quarterOf,
  validityText,
  within24h,
} from './gstForm';
import { CalendarRow } from './gstTypes';

describe('GST form helpers', () => {
  it('labels months and quarters', () => {
    expect(periodLabel('2026-11')).toBe('November 2026');
    expect(periodLabel('2026-12', 'quarterly')).toBe('Oct–Dec 2026');
    expect(periodLabel('2027-03', 'quarterly')).toBe('Jan–Mar 2027');
    expect(lastMonth('2027-01-05')).toBe('2026-12');
    expect(quarterEnd('2026-11')).toBe('2026-12');
  });

  it('lists periods from the registration date, newest first; quarter ends for QRMP', () => {
    expect(periodOptions('2026-12-16', '2026-09-15').map((p) => p.value)).toEqual([
      '2026-12',
      '2026-11',
      '2026-10',
      '2026-09',
    ]);
    expect(periodOptions('2026-12-16', '2026-01-01', 'quarterly').map((p) => p.value)).toEqual([
      '2026-12',
      '2026-09',
      '2026-06',
      '2026-03',
    ]);
  });

  it('knows financial years and TDS quarters', () => {
    expect(fyOf('2026-12-16')).toBe('2026-27');
    expect(fyOf('2027-02-01')).toBe('2026-27');
    expect(fyOptions('2026-12-16', 2)).toEqual(['2026-27', '2025-26']);
    expect([
      quarterOf('2026-04-01'),
      quarterOf('2026-09-30'),
      quarterOf('2026-12-31'),
      quarterOf('2027-03-31'),
    ]).toEqual([1, 2, 3, 4]);
  });

  it('marks late open returns as danger, filed ones as done', () => {
    const row = (over: Partial<CalendarRow>): CalendarRow => ({
      kind: 'gstr3b',
      label: 'GSTR-3B',
      gstRegistrationId: 'r',
      gstin: 'x',
      period: '2026-11',
      dueDate: '2026-12-20',
      status: 'prepared',
      returnId: null,
      arn: null,
      filedOn: null,
      daysLate: 3,
      lateFeeEstimatePaise: 150_00,
      ...over,
    });
    expect(calendarTone(row({}))).toEqual({ label: 'Prepared · 3 days late', tone: 'danger' });
    expect(calendarTone(row({ status: 'filed' }))).toEqual({ label: 'Filed', tone: 'success' });
  });

  it('counts down e-way bill validity and the 24-hour windows', () => {
    const now = new Date('2026-11-10T10:00:00Z');
    expect(validityText('2026-11-12T13:00:00Z', now)).toBe('2 days 3 h left');
    expect(validityText('2026-11-10T15:00:00Z', now)).toBe('5 h left');
    expect(validityText('2026-11-09T15:00:00Z', now)).toBe('Expired');
    expect(validityText(null, now)).toMatch(/Part B/);
    expect(within24h('2026-11-09T11:00:00Z', now)).toBe(true);
    expect(within24h('2026-11-09T09:00:00Z', now)).toBe(false);
  });

  it('reads tax heads typed in rupees and builds the follow-up mail link', () => {
    expect(
      headsFromInputs({ igst: '', cgst: '100', sgst: '100.50', cess: '' }, parseRupees),
    ).toEqual({ igstPaise: 0, cgstPaise: 100_00, sgstPaise: 100_50, cessPaise: 0 });
    expect(headsFromInputs({ igst: 'abc', cgst: '', sgst: '', cess: '' }, parseRupees)).toBeNull();
    expect(mailtoLink('ap@pack.example', 'GSTR-1', 'Dear PackRight,\nPlease file')).toBe(
      'mailto:ap%40pack.example?subject=GSTR-1&body=Dear%20PackRight%2C%0APlease%20file',
    );
  });
});
