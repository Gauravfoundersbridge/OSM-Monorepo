import { DEFAULT_NDR_SETTINGS } from '../settings/order-settings.defaults';
import {
  actionForResponse,
  ageBucket,
  automationStep,
  AutomationFacts,
  availableNdrActions,
  deadlineAfter,
  nextDayIst,
  refusalFor,
} from './ndr-rules';

const now = new Date('2026-12-14T10:00:00Z');
const facts = (over: Partial<AutomationFacts> = {}): AutomationFacts => ({
  status: 'open',
  contactStatus: 'none',
  attemptNo: 1,
  raisedAt: new Date(now.getTime() - 3_600_000),
  lastPromptAt: null,
  reasonCode: 'customer_unavailable',
  assignedTo: null,
  ...over,
});

describe('ndr rules', () => {
  it('offers the spec row actions per status and refuses actions on final cases', () => {
    expect(availableNdrActions('open')).toEqual([
      'contact',
      'reattempt',
      'update_address',
      'rto',
      'mark_fake',
      'assign',
      'note',
      'close',
    ]);
    expect(availableNdrActions('action_sent')).toContain('courier_ack');
    expect(availableNdrActions('reattempt_scheduled')).not.toContain('reattempt');
    expect(availableNdrActions('delivered_after_ndr')).toEqual(['note']);
    expect(refusalFor('converted_to_rto', 'reattempt')).toBe(
      'This NDR is already converted to rto.',
    );
    expect(refusalFor('open', 'reattempt')).toBeNull();
  });

  it('maps customer responses to courier actions', () => {
    expect(actionForResponse('deliver_on_date')).toBe('reattempt');
    expect(actionForResponse('new_address')).toBe('update_address');
    expect(actionForResponse('cancel')).toBe('rto');
  });

  it('sets the deadline at 18:00 IST the next day, across the IST date line', () => {
    // 20:00 IST on 13 Dec = 14:30 UTC → next day 14 Dec.
    expect(nextDayIst(new Date('2026-12-13T14:30:00Z'))).toBe('2026-12-14');
    // 01:00 IST on 14 Dec = 19:30 UTC on 13 Dec → next day 15 Dec.
    expect(nextDayIst(new Date('2026-12-13T19:30:00Z'))).toBe('2026-12-15');
    expect(deadlineAfter(new Date('2026-12-13T14:30:00Z')).toISOString()).toBe(
      '2026-12-14T12:30:00.000Z',
    );
  });

  it('buckets age', () => {
    expect([1, 30, 50, 100].map(ageBucket)).toEqual(['0_24h', '24_48h', '48_72h', '72h_plus']);
  });

  describe('automation', () => {
    const s = DEFAULT_NDR_SETTINGS;
    it('does nothing for a fresh case', () => {
      expect(automationStep(facts(), s, now)).toBeNull();
    });
    it('converts to RTO after M attempts (§16.8)', () => {
      expect(automationStep(facts({ attemptNo: 3 }), s, now)?.kind).toBe('auto_rto');
      expect(
        automationStep(facts({ attemptNo: 2 }), { ...s, autoRtoAfterAttempts: 2 }, now)?.kind,
      ).toBe('auto_rto');
    });
    it('converts to RTO after K days', () => {
      const raisedAt = new Date(now.getTime() - 8 * 86_400_000);
      expect(automationStep(facts({ raisedAt }), s, now)).toEqual({
        kind: 'auto_rto',
        reason: 'Open for 8 days (limit 7).',
      });
    });
    it('assigns to the desk when the prompt gets no reply in N hours', () => {
      const lastPromptAt = new Date(now.getTime() - 5 * 3_600_000);
      expect(
        automationStep(facts({ status: 'awaiting_customer', lastPromptAt }), s, now)?.kind,
      ).toBe('assign_desk');
      const recent = new Date(now.getTime() - 3_600_000);
      expect(
        automationStep(facts({ status: 'awaiting_customer', lastPromptAt: recent }), s, now),
      ).toBeNull();
    });
    it('RTOs refused deliveries at once only when the brand rule is on', () => {
      expect(automationStep(facts({ reasonCode: 'refused' }), s, now)).toBeNull();
      expect(
        automationStep(
          facts({ reasonCode: 'refused' }),
          { ...s, rtoImmediatelyOnRefused: true },
          now,
        )?.kind,
      ).toBe('auto_rto');
    });
    it('leaves cases waiting on the courier alone', () => {
      expect(
        automationStep(facts({ status: 'reattempt_scheduled', attemptNo: 5 }), s, now),
      ).toBeNull();
      expect(automationStep(facts({ status: 'action_sent', attemptNo: 5 }), s, now)).toBeNull();
      expect(automationStep(facts({ status: 'closed', attemptNo: 5 }), s, now)).toBeNull();
    });
  });
});
