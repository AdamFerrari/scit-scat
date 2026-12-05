/** A source of uniformly distributed numbers in [0, 1). Injected so the engine stays deterministic. */
export type Rng = () => number;

/**
 * Small, fast, seedable PRNG (mulberry32). Use for tests and the simulator.
 * Its 32-bit state can't reach every possible deck order, so real games should use `cryptoRng`.
 */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cryptographically strong RNG for real games (Web Crypto, available in Node and browsers). */
export function cryptoRng(): Rng {
  const buffer = new Uint32Array(1);
  return () => {
    globalThis.crypto.getRandomValues(buffer);
    return (buffer[0] ?? 0) / 4294967296;
  };
}

/** Unbiased Fisher–Yates shuffle. Returns a new array. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}
