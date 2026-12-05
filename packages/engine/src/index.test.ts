import { describe, expect, it } from 'vitest';
import { MAX_PLAYERS, MIN_PLAYERS, STARTING_CHIPS } from './index.ts';

describe('engine constants', () => {
  it('match docs/rules.md and the plan decisions', () => {
    expect(MIN_PLAYERS).toBe(2);
    expect(MAX_PLAYERS).toBe(8);
    expect(STARTING_CHIPS).toBe(3);
  });
});
