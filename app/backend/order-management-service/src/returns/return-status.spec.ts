import { returnEventType } from './return-status';

describe('returnEventType', () => {
  it('names the Build Spec §12 return events', () => {
    expect(returnEventType('approved')).toBe('oms.return.approved');
    expect(returnEventType('received')).toBe('oms.return.received');
    expect(returnEventType('qc_passed')).toBe('oms.return.graded');
    expect(returnEventType('qc_failed')).toBe('oms.return.graded');
    expect(returnEventType('closed')).toBe('oms.return.closed');
    expect(returnEventType('requested')).toBe('oms.return.updated');
  });
});
