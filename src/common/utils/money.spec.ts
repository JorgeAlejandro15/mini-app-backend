import { formatCents, parseMoneyToCents } from './money';

describe('money', () => {
  it('formats cents as a two-decimal string', () => {
    expect(formatCents(0)).toBe('0.00');
    expect(formatCents(19)).toBe('0.19');
    expect(formatCents(149)).toBe('1.49');
  });

  it('parses integers and decimals with up to two places', () => {
    expect(parseMoneyToCents('0.99')).toBe(99);
    expect(parseMoneyToCents('3.5')).toBe(350);
    expect(parseMoneyToCents(1)).toBe(100);
  });

  it('rejects negatives, scientific notation and more than two decimals', () => {
    expect(() => parseMoneyToCents('-1')).toThrow();
    expect(() => parseMoneyToCents('1e2')).toThrow();
    expect(() => parseMoneyToCents('1.234')).toThrow();
  });
});
