import { availableActions, transition } from '../machine';
import { approvalsRequired, defaultRefundSource, refundMachine } from './refund-machine';

describe('refundMachine', () => {
  it('runs pending approval → approved → processing → completed', () => {
    expect(transition(refundMachine, 'pending_approval', 'approve', {})).toMatchObject({
      ok: true,
      to: 'approved',
    });
    expect(transition(refundMachine, 'approved', 'execute', {})).toMatchObject({
      ok: true,
      to: 'processing',
    });
    expect(transition(refundMachine, 'processing', 'complete', {})).toMatchObject({
      ok: true,
      to: 'completed',
    });
  });

  it('retries a failed refund and never leaves completed or rejected', () => {
    expect(transition(refundMachine, 'failed', 'retry', {})).toMatchObject({
      ok: true,
      to: 'processing',
    });
    expect(transition(refundMachine, 'completed', 'retry', {}).ok).toBe(false);
    expect(transition(refundMachine, 'rejected', 'approve', {}).ok).toBe(false);
    expect(transition(refundMachine, 'approved', 'complete', {}).ok).toBe(false);
  });

  it('offers only approve and reject while pending', () => {
    const enabled = availableActions(refundMachine, 'pending_approval', {})
      .filter((a) => a.enabled)
      .map((a) => a.action);
    expect(enabled).toEqual(['approve', 'reject']);
  });
});

describe('approvalsRequired', () => {
  const s = { autoApproveUpToPaise: 50_000, secondApprovalAbovePaise: 1_000_000 };
  it.each([
    [1, 0],
    [50_000, 0],
    [50_001, 1],
    [1_000_000, 1],
    [1_000_001, 2],
  ])('%i paise needs %i approvals', (amount, expected) => {
    expect(approvalsRequired(amount, s)).toBe(expected);
  });
});

describe('defaultRefundSource', () => {
  it('picks marketplace, store credit, gateway or bank transfer', () => {
    expect(defaultRefundSource({ marketplace: true, paymentMode: 'prepaid' })).toBe('marketplace');
    expect(
      defaultRefundSource({ marketplace: false, paymentMode: 'cod', preferStoreCredit: true }),
    ).toBe('store_credit');
    expect(defaultRefundSource({ marketplace: false, paymentMode: 'prepaid' })).toBe('gateway');
    expect(defaultRefundSource({ marketplace: false, paymentMode: 'cod' })).toBe('bank_transfer');
  });
});
