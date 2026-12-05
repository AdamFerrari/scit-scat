import { describe, expect, it } from 'vitest';
import { cryptoRng, seededRng, shuffle } from './rng.ts';

describe('seededRng', () => {
  it('is deterministic for a seed and stays in [0, 1)', () => {
    const a = seededRng(99);
    const b = seededRng(99);
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('differs between seeds', () => {
    expect(seededRng(1)()).not.toBe(seededRng(2)());
  });
});

describe('cryptoRng', () => {
  it('stays in [0, 1)', () => {
    const rng = cryptoRng();
    for (let i = 0; i < 1000; i++) {
      const x = rng();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe('shuffle', () => {
  it('returns a permutation and leaves the input alone', () => {
    const input = Array.from({ length: 52 }, (_, i) => i);
    const output = shuffle(input, seededRng(5));
    expect(input).toEqual(Array.from({ length: 52 }, (_, i) => i));
    expect([...output].sort((x, y) => x - y)).toEqual(input);
    expect(output).not.toEqual(input);
  });

  it('is roughly uniform', () => {
    // Each of the 6 orders of 3 items should appear about 1/6 of the time.
    const rng = seededRng(7);
    const counts = new Map<string, number>();
    const trials = 60_000;
    for (let i = 0; i < trials; i++) {
      const key = shuffle(['a', 'b', 'c'], rng).join('');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    expect(counts.size).toBe(6);
    for (const count of counts.values()) {
      expect(Math.abs(count - trials / 6)).toBeLessThan(trials * 0.01);
    }
  });
});
