import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type Card, cardId } from './cards.ts';
import { simulateGame } from './sim/simulate.ts';
import type { GameState } from './types.ts';
import { type GameView, publicView, viewFor } from './views.ts';

// Each simulated game checks every invariant after every action (see invariants.ts):
// all 52 cards accounted for, 3 cards per hand between turns, chips + pot constant, the current
// player and dealer always active, and a single winner at the end. simulateGame throws on the
// first violation, and also if a game fails to finish.

const gameOptions = fc.record({
  seed: fc.integer({ min: 0, max: 2 ** 31 - 1 }),
  playerCount: fc.integer({ min: 2, max: 8 }),
  strategy: fc.constantFrom('random' as const, 'greedy' as const, 'mixed' as const),
  removeChance: fc.constantFrom(0, 0.002, 0.02),
});

// Hundreds of full games take a few seconds, and longer on a slow CI machine.
describe('game properties', { timeout: 30_000 }, () => {
  it('every game keeps its invariants and finishes with one winner', () => {
    fc.assert(
      fc.property(gameOptions, (options) => {
        const { state } = simulateGame({ ...options, maxSteps: 50_000 });
        expect(state.phase).toBe('gameOver');
        expect(state.players.filter((p) => p.status === 'active')).toHaveLength(1);
      }),
      { numRuns: 300 },
    );
  });

  it('games are reproducible from their seed', () => {
    fc.assert(
      fc.property(gameOptions, (options) => {
        expect(simulateGame(options).state).toEqual(simulateGame(options).state);
      }),
      { numRuns: 25 },
    );
  });

  it("no view ever reveals another player's cards, the stock, or buried discards", () => {
    fc.assert(
      fc.property(gameOptions, (options) => {
        simulateGame({
          ...options,
          onEvent: (_event, state) => {
            for (const p of state.players) assertNoLeaks(state, viewFor(state, p.id), p.id);
            assertNoLeaks(state, publicView(state), null);
          },
        });
      }),
      { numRuns: 60 },
    );
  });
});

/** Collect every card object anywhere inside a view. */
function cardsIn(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) cardsIn(item, found);
  } else if (value && typeof value === 'object') {
    if ('rank' in value && 'suit' in value) found.push(cardId(value as Card));
    else for (const item of Object.values(value)) cardsIn(item, found);
  }
  return found;
}

function assertNoLeaks(state: GameState, view: GameView, viewerId: string | null): void {
  const r = state.round;
  if (!r) return; // between rounds the only cards shown are the finished round's revealed hands
  const hidden = new Set(
    [
      ...r.stock,
      ...r.discard.slice(0, -1),
      ...state.players.filter((p) => p.id !== viewerId).flatMap((p) => p.hand),
    ].map(cardId),
  );
  const leaked = cardsIn(view).filter((id) => hidden.has(id));
  expect(leaked, `view for ${viewerId ?? 'spectator'}`).toEqual([]);
}
