import { describe, expect, it } from 'vitest';
import { secondsLeft } from './useCountdown.ts';

describe('secondsLeft', () => {
  it('rounds up to whole seconds and never goes below zero', () => {
    expect(secondsLeft(10_000, 0, 0)).toBe(10);
    expect(secondsLeft(10_000, 0, 9_001)).toBe(1);
    expect(secondsLeft(10_000, 0, 12_000)).toBe(0);
  });

  it('corrects for a phone clock that is behind the server', () => {
    // Server is 5s ahead: 10s deadline seen at local time 0 is really 5s away.
    expect(secondsLeft(10_000, 5_000, 0)).toBe(5);
  });
});
