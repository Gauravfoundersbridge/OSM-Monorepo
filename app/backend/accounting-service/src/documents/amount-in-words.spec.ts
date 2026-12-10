import { indianWords, rupeesInWords } from './amount-in-words';

describe('amount in words (Indian system)', () => {
  it.each([
    [0, 'Zero'],
    [7, 'Seven'],
    [19, 'Nineteen'],
    [45, 'Forty Five'],
    [100, 'One Hundred'],
    [118, 'One Hundred Eighteen'],
    [59_000, 'Fifty Nine Thousand'],
    [1_00_000, 'One Lakh'],
    [12_34_567, 'Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven'],
    [1_00_00_000, 'One Crore'],
    [2_05_00_01_001, 'Two Hundred Five Crore One Thousand One'],
  ])('%d → %s', (n, words) => expect(indianWords(n)).toBe(words));

  it('rupees and paise', () => {
    expect(rupeesInWords(59_000_00)).toBe('Indian Rupee Fifty Nine Thousand Only');
    expect(rupeesInWords(1_180_50)).toBe(
      'Indian Rupee One Thousand One Hundred Eighty and Fifty Paise Only',
    );
    expect(rupeesInWords(-5)).toBe('Minus Indian Rupee Zero and Five Paise Only');
    expect(() => indianWords(1.5)).toThrow(RangeError);
  });
});
