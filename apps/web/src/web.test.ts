import { describe, expect, it } from 'vitest';
import { formatCents } from './components/ui';

describe('@shuks/web utilities', () => {
  it('formats integer cents into USD currency accurately', () => {
    expect(formatCents(0)).toBe('$0.00');
    expect(formatCents(1480)).toBe('$14.80');
    expect(formatCents(12500)).toBe('$125.00');
  });
});
