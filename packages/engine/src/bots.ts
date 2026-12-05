import { type Card, scoreHand } from './cards.ts';
import type { Rng } from './rng.ts';
import type { Action, GameState } from './types.ts';

/** Picks the next action for whoever has to act, or null if nobody can (game over). */
export type Bot = (state: GameState, rng: Rng) => Action | null;

function pick<T>(items: readonly T[], rng: Rng): T {
  const item = items[Math.floor(rng() * items.length)];
  if (item === undefined) throw new Error('pick from empty list');
  return item;
}

function actor(state: GameState): { id: string; hand: Card[] } | null {
  if (state.phase === 'gameOver') return null;
  const seat = state.phase === 'awaitingDeal' ? state.dealerSeat : state.round?.currentSeat;
  return seat === undefined ? null : (state.players[seat] ?? null);
}

/** Best score keeping 3 of these 4 cards, and the card to throw away to get it. */
function bestDiscard(hand: readonly Card[]): { card: Card; score: number } {
  let best: { card: Card; score: number } | null = null;
  for (const [i, card] of hand.entries()) {
    const score = scoreHand(hand.filter((_, j) => j !== i));
    if (!best || score > best.score) best = { card, score };
  }
  if (!best) throw new Error('empty hand');
  return best;
}

/** Makes any legal move at random. Knocks with probability `knockChance` when allowed. */
export function randomBot(knockChance = 0.15): Bot {
  return (state, rng) => {
    const me = actor(state);
    if (!me) return null;
    switch (state.phase) {
      case 'awaitingDeal':
        return { type: 'deal', playerId: me.id };
      case 'awaitingDraw':
        if (state.round?.knockerSeat === null && rng() < knockChance) {
          return { type: 'knock', playerId: me.id };
        }
        return { type: rng() < 0.5 ? 'drawDiscard' : 'drawStock', playerId: me.id };
      default:
        return { type: 'discard', playerId: me.id, card: pick(me.hand, rng) };
    }
  };
}

/**
 * Plays sensibly: takes the discard when it improves the hand, always keeps the best 3 cards,
 * and knocks once its score reaches `knockAt`.
 */
export function greedyBot(knockAt = 26): Bot {
  return (state, rng) => {
    const me = actor(state);
    if (!me) return null;
    const r = state.round;
    switch (state.phase) {
      case 'awaitingDeal':
        return { type: 'deal', playerId: me.id };
      case 'awaitingDraw': {
        if (r?.knockerSeat === null && scoreHand(me.hand) >= knockAt) {
          return { type: 'knock', playerId: me.id };
        }
        const top = r?.discard.at(-1);
        const improves = top && bestDiscard([...me.hand, top]).score > scoreHand(me.hand);
        return { type: improves ? 'drawDiscard' : 'drawStock', playerId: me.id };
      }
      default: {
        // Break ties randomly so simulated games don't all look the same.
        const { score } = bestDiscard(me.hand);
        const options = me.hand.filter(
          (_, i) => scoreHand(me.hand.filter((__, j) => j !== i)) === score,
        );
        return { type: 'discard', playerId: me.id, card: pick(options, rng) };
      }
    }
  };
}
