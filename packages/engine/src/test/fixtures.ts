import { expect } from 'vitest';
import { type Card, cardId, createDeck, parseCards } from '../cards.ts';
import { apply, dealWithDeck } from '../game.ts';
import { checkInvariants } from '../invariants.ts';
import { seededRng } from '../rng.ts';
import type {
  Action,
  EngineErrorCode,
  GameEvent,
  GameState,
  PlayerState,
  PlayerStatus,
} from '../types.ts';

export const rng = seededRng(12345);

export const id = (seat: number): string => `p${seat + 1}`;

interface TableOptions {
  players: number;
  chips?: number[];
  status?: PlayerStatus[];
  dealerSeat?: number;
  pot?: number;
}

/** A game waiting for the deal, with fixed (unshuffled) seats p1, p2, … */
export function table(opts: TableOptions): GameState {
  const players: PlayerState[] = Array.from({ length: opts.players }, (_, seat) => ({
    id: id(seat),
    name: `P${seat + 1}`,
    chips: opts.chips?.[seat] ?? 3,
    status: opts.status?.[seat] ?? 'active',
    hand: [],
  }));
  const pot = opts.pot ?? 0;
  return {
    version: 0,
    players,
    pot,
    totalChips: players.reduce((sum, p) => sum + p.chips, 0) + pot,
    dealerSeat: opts.dealerSeat ?? 0,
    phase: 'awaitingDeal',
    roundNumber: 0,
    round: null,
    lastRound: null,
    winnerId: null,
    cancelled: false,
  };
}

interface RoundOptions extends TableOptions {
  /** Each active seat's hand, e.g. ['AS KS QS', '2H 3H 4H']. Use '' for players who are out. */
  hands: string[];
  /** Discard pile from bottom to top. Defaults to a single card not used elsewhere. */
  discard?: string;
  /** The next cards to be drawn from the stock, in draw order. */
  stock?: string;
  currentSeat?: number;
  knockerSeat?: number | null;
}

/** A round in progress (awaiting a draw) with exact hands, discard pile and stock. */
export function midRound(opts: RoundOptions): GameState {
  const state = table(opts);
  const hands = opts.hands.map(parseCards);
  const used = new Set<string>();
  const take = (cards: Card[]): Card[] => {
    for (const card of cards) {
      if (used.has(cardId(card))) throw new Error(`Fixture uses ${cardId(card)} twice`);
      used.add(cardId(card));
    }
    return cards;
  };

  hands.forEach((hand, seat) => {
    const p = state.players[seat];
    if (p) p.hand = take(hand);
  });
  const stockTop = take(parseCards(opts.stock ?? ''));
  let discard = opts.discard === undefined ? null : take(parseCards(opts.discard));
  const rest = createDeck().filter((c) => !used.has(cardId(c)));
  if (!discard) discard = [rest.shift() as Card];

  state.phase = 'awaitingDraw';
  state.roundNumber = 1;
  state.round = {
    // Top of the stock is the last element.
    stock: [...rest, ...[...stockTop].reverse()],
    discard,
    currentSeat: opts.currentSeat ?? ((opts.dealerSeat ?? 0) + 1) % opts.players,
    knockerSeat: opts.knockerSeat ?? null,
    drawnCard: null,
  };
  expect(checkInvariants(state)).toEqual([]);
  return state;
}

/**
 * Deal a round from a deck rigged so each active seat receives `hands[seat]` and the first
 * face-up discard is `discardTop`.
 */
export function rigDeal(state: GameState, hands: string[], discardTop = '2C'): GameState {
  const parsed = hands.map(parseCards);
  const n = state.players.length;
  const order: number[] = [];
  for (let step = 1; step <= n; step++) {
    const seat = (state.dealerSeat + step) % n;
    if (state.players[seat]?.status === 'active') order.push(seat);
  }
  const sequence: Card[] = [];
  for (let pass = 0; pass < 3; pass++) {
    for (const seat of order) {
      const card = parsed[seat]?.[pass];
      if (!card) throw new Error(`No card ${pass} for seat ${seat}`);
      sequence.push(card);
    }
  }
  sequence.push(...parseCards(discardTop));
  const usedIds = new Set(sequence.map(cardId));
  const rest = createDeck().filter((c) => !usedIds.has(cardId(c)));
  const deck = [...rest, ...sequence.reverse()];

  const result = dealWithDeck(state, deck, rng);
  if (!result.ok) throw new Error(result.error.message);
  expectConsistent(result.state);
  return result.state;
}

export function expectConsistent(state: GameState): void {
  expect(checkInvariants(state)).toEqual([]);
}

/** Apply an action that must succeed; checks invariants afterwards. */
export function act(state: GameState, action: Action): { state: GameState; events: GameEvent[] } {
  const result = apply(state, action, rng);
  if (!result.ok) throw new Error(`Expected ${action.type} to succeed: ${result.error.message}`);
  expectConsistent(result.state);
  return { state: result.state, events: result.events };
}

/** Apply a sequence of actions that must all succeed, collecting every event. */
export function play(
  state: GameState,
  actions: Action[],
): { state: GameState; events: GameEvent[] } {
  const events: GameEvent[] = [];
  for (const action of actions) {
    const result = act(state, action);
    state = result.state;
    events.push(...result.events);
  }
  return { state, events };
}

/** Apply an action that must be rejected with `code`; checks nothing changed. */
export function expectRejected(state: GameState, action: Action, code: EngineErrorCode): void {
  const before = structuredClone(state);
  const result = apply(state, action, rng);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe(code);
  expect(state).toEqual(before);
}

// Shorthand action builders.
export const deal = (seat: number): Action => ({ type: 'deal', playerId: id(seat) });
export const drawDiscard = (seat: number): Action => ({ type: 'drawDiscard', playerId: id(seat) });
export const drawStock = (seat: number): Action => ({ type: 'drawStock', playerId: id(seat) });
export const knock = (seat: number): Action => ({ type: 'knock', playerId: id(seat) });
export const discard = (seat: number, card: string): Action => ({
  type: 'discard',
  playerId: id(seat),
  card: parseCards(card)[0] as Card,
});
export const resign = (seat: number): Action => ({
  type: 'removePlayer',
  playerId: id(seat),
  reason: 'resigned',
});
export const kick = (seat: number): Action => ({
  type: 'removePlayer',
  playerId: id(seat),
  reason: 'kicked',
});

/** A full "draw from stock, then throw that same card away" turn. */
export function passTurn(state: GameState, seat: number): GameState {
  const drawn = act(state, drawStock(seat)).state;
  const card = drawn.round?.drawnCard;
  if (!card) throw new Error('no drawn card');
  return act(drawn, { type: 'discard', playerId: id(seat), card }).state;
}

export const cards = parseCards;
export const chipsOf = (state: GameState): number[] => state.players.map((p) => p.chips);
export const statusOf = (state: GameState): PlayerStatus[] => state.players.map((p) => p.status);
export const eventTypes = (events: GameEvent[]): string[] => events.map((e) => e.type);
