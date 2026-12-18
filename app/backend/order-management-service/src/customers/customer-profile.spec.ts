import { addressQuality } from './customer-profile.service';

describe('addressQuality', () => {
  it('scores a complete address with a known pincode at 100', () => {
    expect(
      addressQuality(
        {
          line1: 'Flat 402, Lotus Towers',
          line2: 'Andheri East',
          landmark: 'Near metro',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400069',
        },
        true,
      ),
    ).toBe(100);
  });

  it('scores a vague address low', () => {
    expect(
      addressQuality({ line1: 'Near temple', city: '', state: '', pincode: '12345' }, false),
    ).toBe(25);
  });

  it('gives credit for a valid pincode even when it is not in the master', () => {
    const base = {
      line1: 'House 12, Main road',
      city: 'Agra',
      state: 'Uttar Pradesh',
      pincode: '282001',
    };
    expect(addressQuality(base, true) - addressQuality(base, false)).toBe(15);
  });
});
