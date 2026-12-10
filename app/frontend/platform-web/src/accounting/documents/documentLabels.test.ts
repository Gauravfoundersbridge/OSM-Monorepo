import { describe, expect, it } from 'vitest';
import {
  count,
  documentPath,
  fileNameFrom,
  ruleLabel,
  splitRecipients,
  statementPresets,
} from './documentLabels';

describe('B3e helpers', () => {
  it('counts in plain English', () => {
    expect(count(1, 'row')).toBe('1 row');
    expect(count(3, 'good row')).toBe('3 good rows');
    expect(count(0, 'entry', 'entries')).toBe('0 entries');
  });

  it('names reminder rules like the service', () => {
    expect(ruleLabel(-3)).toBe('3 days before due');
    expect(ruleLabel(0)).toBe('On the due date');
    expect(ruleLabel(1)).toBe('1 day overdue');
    expect(ruleLabel(15)).toBe('15 days overdue');
  });

  it('splits recipients on commas, semicolons and lines, dropping blanks and repeats', () => {
    expect(splitRecipients(' a@x.com, b@y.com;\nc@z.com,, a@x.com ')).toEqual([
      'a@x.com',
      'b@y.com',
      'c@z.com',
    ]);
    expect(splitRecipients('')).toEqual([]);
  });

  it('reads the file name the service sends', () => {
    expect(fileNameFrom('inline; filename="INV-26-27-00001.pdf"', 'x.pdf')).toBe(
      'INV-26-27-00001.pdf',
    );
    expect(fileNameFrom(undefined, 'x.pdf')).toBe('x.pdf');
  });

  it('links each document kind to its screen', () => {
    expect(documentPath('reminder', 'i1')).toBe('/accounting/invoices/i1');
    expect(documentPath('statement', 'c1')).toBe('/accounting/customers/c1');
    expect(documentPath('challan', 'd1')).toBe('/accounting/delivery-challans/d1');
  });

  it('offers statement periods by month and Indian financial year', () => {
    expect(statementPresets('2026-12-10')).toEqual([
      { label: 'This month', from: '2026-12-01', to: '2026-12-10' },
      { label: 'Last month', from: '2026-11-01', to: '2026-11-30' },
      { label: 'This financial year', from: '2026-04-01', to: '2026-12-10' },
      { label: 'Last financial year', from: '2025-04-01', to: '2026-03-31' },
    ]);
    expect(statementPresets('2027-01-15')[1]).toEqual({
      label: 'Last month',
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(statementPresets('2027-02-05')[2].from).toBe('2026-04-01');
  });
});
