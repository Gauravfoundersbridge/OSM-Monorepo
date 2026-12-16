import { AccountForCheck, CoverageRow, decideServiceability } from './serviceability-rules';

const account = (over: Partial<AccountForCheck> = {}): AccountForCheck => ({
  id: 'acc-1',
  label: 'Delhivery Surface',
  provider: 'delhivery',
  status: 'active',
  maxWeightG: null,
  maxCodPaise: null,
  ...over,
});
const row = (over: Partial<CoverageRow> = {}): CoverageRow => ({
  courierAccountId: 'acc-1',
  mode: 'surface',
  cod: true,
  prepaid: true,
  reverse: false,
  tatDays: 4,
  ...over,
});
const prepaid = { pincode: '110001', paymentMode: 'prepaid' };
const cod = { pincode: '110001', paymentMode: 'cod' };

describe('decideServiceability', () => {
  it('serves a pincode with a matching row and reports its TAT and flags', () => {
    expect(decideServiceability(account(), [row()], undefined, cod)).toEqual({
      courierAccountId: 'acc-1',
      label: 'Delhivery Surface',
      provider: 'delhivery',
      mode: 'surface',
      serviceable: true,
      tatDays: 4,
      preferred: false,
      cod: true,
      prepaid: true,
      reverse: false,
    });
  });

  it('is not serviceable without a row for the account', () => {
    const result = decideServiceability(
      account(),
      [row({ courierAccountId: 'other' })],
      undefined,
      prepaid,
    );
    expect(result).toMatchObject({
      serviceable: false,
      reason: 'No coverage data for this pincode',
    });
  });

  it('needs the requested mode when one is given; otherwise picks the fastest usable mode', () => {
    const rows = [row({ mode: 'surface', tatDays: 5 }), row({ mode: 'express', tatDays: 2 })];
    expect(
      decideServiceability(account(), rows, undefined, { ...prepaid, mode: 'air' }),
    ).toMatchObject({
      serviceable: false,
      reason: 'No air service at this pincode',
    });
    expect(decideServiceability(account(), rows, undefined, prepaid)).toMatchObject({
      serviceable: true,
      mode: 'express',
      tatDays: 2,
    });
    expect(
      decideServiceability(account(), rows, undefined, { ...prepaid, mode: 'surface' }),
    ).toMatchObject({
      mode: 'surface',
      tatDays: 5,
    });
  });

  it('skips a faster mode that cannot take COD', () => {
    const rows = [
      row({ mode: 'express', tatDays: 1, cod: false }),
      row({ mode: 'surface', tatDays: 5 }),
    ];
    expect(decideServiceability(account(), rows, undefined, cod)).toMatchObject({
      serviceable: true,
      mode: 'surface',
    });
  });

  it('checks COD, prepaid and reverse support', () => {
    expect(decideServiceability(account(), [row({ cod: false })], undefined, cod)).toMatchObject({
      serviceable: false,
      reason: 'Cash on delivery is not available at this pincode',
    });
    expect(
      decideServiceability(account(), [row({ prepaid: false })], undefined, prepaid),
    ).toMatchObject({
      serviceable: false,
      reason: 'Prepaid delivery is not available at this pincode',
    });
    expect(
      decideServiceability(account(), [row({ reverse: false })], undefined, {
        ...prepaid,
        reverse: true,
      }),
    ).toMatchObject({
      serviceable: false,
      reason: 'Reverse pickup is not available at this pincode',
    });
    expect(
      decideServiceability(account(), [row({ reverse: true, cod: false })], undefined, {
        ...cod,
        reverse: true,
      }),
    ).toMatchObject({ serviceable: true });
  });

  it('refuses paused or disabled accounts', () => {
    expect(
      decideServiceability(account({ status: 'paused' }), [row()], undefined, prepaid),
    ).toMatchObject({
      serviceable: false,
      reason: 'Courier account is paused',
    });
  });

  it('applies the account weight and COD amount limits only when set', () => {
    const limited = account({ maxWeightG: 10_000, maxCodPaise: 5_000_000 });
    expect(
      decideServiceability(limited, [row()], undefined, { ...prepaid, weightG: 12_000 }),
    ).toMatchObject({
      serviceable: false,
      reason: "Weight is above this account's limit of 10 kg",
    });
    expect(
      decideServiceability(limited, [row()], undefined, { ...cod, codAmountPaise: 6_000_000 }),
    ).toMatchObject({
      serviceable: false,
      reason: "COD amount is above this account's limit of ₹50,000",
    });
    expect(
      decideServiceability(limited, [row()], undefined, {
        ...cod,
        weightG: 9_000,
        codAmountPaise: 4_000_000,
      }),
    ).toMatchObject({ serviceable: true });
    expect(
      decideServiceability(account(), [row()], undefined, {
        ...cod,
        weightG: 90_000,
        codAmountPaise: 9e9,
      }),
    ).toMatchObject({ serviceable: true });
  });

  it('a block override makes the pincode unserviceable with its reason', () => {
    const result = decideServiceability(
      account(),
      [row()],
      { courierAccountId: 'acc-1', action: 'block', reason: 'Repeated RTO' },
      prepaid,
    );
    expect(result).toMatchObject({
      serviceable: false,
      reason: 'Blocked for this pincode: Repeated RTO',
    });
  });

  it('a prefer override flags the courier and keeps it serviceable', () => {
    const result = decideServiceability(
      account(),
      [row()],
      { courierAccountId: 'acc-1', action: 'prefer', reason: 'Best NE partner' },
      prepaid,
    );
    expect(result).toMatchObject({ serviceable: true, preferred: true });
  });
});
