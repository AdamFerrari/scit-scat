import { describe, expect, it } from 'vitest';
import { RateLimiter } from './rate-limit.ts';

describe('RateLimiter', () => {
  it('allows a burst, then refills steadily', () => {
    let now = 0;
    const limiter = new RateLimiter(3, 3000, () => now);
    expect([1, 2, 3, 4].map(() => limiter.take('ann'))).toEqual([true, true, true, false]);
    expect(limiter.take('bob')).toBe(true); // separate bucket
    now = 999;
    expect(limiter.take('ann')).toBe(false);
    now = 1000;
    expect(limiter.take('ann')).toBe(true);
    expect(limiter.take('ann')).toBe(false);
    now = 100_000;
    expect([1, 2, 3, 4].map(() => limiter.take('ann'))).toEqual([true, true, true, false]);
  });

  it('a limit of 0 means no limit', () => {
    const limiter = new RateLimiter(0, 1000);
    for (let i = 0; i < 1000; i++) expect(limiter.take('ann')).toBe(true);
  });

  it('prunes buckets that have refilled', () => {
    let now = 0;
    const limiter = new RateLimiter(2, 1000, () => now);
    limiter.take('ann');
    now = 1000;
    limiter.prune();
    expect((limiter as unknown as { buckets: Map<string, unknown> }).buckets.size).toBe(0);
  });
});
