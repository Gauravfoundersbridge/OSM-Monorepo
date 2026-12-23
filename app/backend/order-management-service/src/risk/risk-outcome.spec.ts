import 'reflect-metadata';
import { DEFAULT_CONFIRMATION_AND_RISK } from '../settings/p9-sections';
import { decideOutcome, OutcomeInput } from './risk.service';

const s = DEFAULT_CONFIRMATION_AND_RISK;
const base: OutcomeInput = {
  band: 'low',
  paymentMode: 'prepaid',
  totalPaise: 99_900,
  tier: 'metro',
  status: 'received',
};

describe('decideOutcome', () => {
  it('low prepaid auto-confirms', () => expect(decideOutcome(base, s, false)).toBe('auto_confirm'));

  it('low prepaid stays for the desk when auto-confirm prepaid is off', () =>
    expect(decideOutcome(base, { ...s, autoConfirmPrepaid: false }, false)).toBe('desk_review'));

  it('low COD auto-confirms only below the COD amount', () => {
    expect(decideOutcome({ ...base, paymentMode: 'cod', totalPaise: 150_000 }, s, false)).toBe(
      'auto_confirm',
    );
    expect(decideOutcome({ ...base, paymentMode: 'cod', totalPaise: 250_000 }, s, false)).toBe(
      'desk_review',
    );
  });

  it('medium asks the customer, high goes to the call desk or a hold', () => {
    expect(decideOutcome({ ...base, band: 'medium' }, s, false)).toBe('customer_confirmation');
    expect(decideOutcome({ ...base, band: 'high' }, s, false)).toBe('desk_call');
    expect(decideOutcome({ ...base, band: 'high' }, s, true)).toBe('hold_risk');
  });

  it('COD above the pincode-tier limit is held before scoring', () => {
    expect(
      decideOutcome(
        { ...base, paymentMode: 'cod', tier: 'rest', totalPaise: 1_600_000, band: 'low' },
        s,
        false,
      ),
    ).toBe('hold_cod_limit');
    expect(
      decideOutcome(
        { ...base, paymentMode: 'cod', tier: 'metro', totalPaise: 1_600_000 },
        s,
        false,
      ),
    ).toBe('desk_review');
  });

  it('risk switched off treats every order as low', () =>
    expect(decideOutcome({ ...base, band: 'high' }, { ...s, riskEnabled: false }, false)).toBe(
      'auto_confirm',
    ));

  it('orders past Received are only recorded', () =>
    expect(decideOutcome({ ...base, status: 'on_hold', band: 'high' }, s, true)).toBe('recorded'));
});
