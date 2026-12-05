import { describe, expect, it } from 'vitest';
import { type Card, cardId } from './cards.ts';
import { createGame, dealWithDeck } from './game.ts';
import { checkInvariants } from './invariants.ts';
import { seededRng } from './rng.ts';
import type { GameState } from './types.ts';
import {
  act,
  cards,
  chipsOf,
  deal,
  expectRejected,
  id,
  rigDeal,
  rng,
  statusOf,
  table,
} from './test/fixtures.ts';

const people = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `u${i}`, name: `User ${i}` }));

describe('createGame', () => {
  it('rules: each player starts with 3 chips, and the game waits for the first deal', () => {
    const { state, events } = createGame(people(4), seededRng(1));
    expect(chipsOf(state)).toEqual([3, 3, 3, 3]);
    expect(state.pot).toBe(0);
    expect(state.totalChips).toBe(12);
    expect(state.phase).toBe('awaitingDeal');
    expect(state.dealerSeat).toBe(0);
    expect(events).toEqual([
      {
        type: 'gameStarted',
        seatOrder: state.players.map((p) => p.id),
        dealerId: state.players[0]?.id,
      },
    ]);
    expect(checkInvariants(state)).toEqual([]);
  });

  it('decision 10: needs at least 2 players; goals: at most 8', () => {
    expect(() => createGame(people(1), rng)).toThrow();
    expect(() => createGame(people(9), rng)).toThrow();
    expect(() => createGame(people(2), rng)).not.toThrow();
    expect(() => createGame(people(8), rng)).not.toThrow();
  });

  it('rejects duplicate player ids', () => {
    expect(() =>
      createGame(
        [
          { id: 'a', name: 'A' },
          { id: 'a', name: 'B' },
        ],
        rng,
      ),
    ).toThrow();
  });

  it('decision 19: seats are shuffled, randomizing play order and the first dealer', () => {
    const orders = new Set<string>();
    const firstDealers = new Set<string>();
    for (let seed = 0; seed < 200; seed++) {
      const { state } = createGame(people(4), seededRng(seed));
      orders.add(state.players.map((p) => p.id).join(','));
      firstDealers.add(state.players[state.dealerSeat]?.id ?? '');
      expect(new Set(state.players.map((p) => p.id))).toEqual(new Set(people(4).map((p) => p.id)));
    }
    expect(orders.size).toBe(24); // all 4! seatings occur
    expect(firstDealers.size).toBe(4);
  });
});

describe('dealing', () => {
  it('only the dealer can deal', () => {
    const state = table({ players: 3, dealerSeat: 1 });
    expectRejected(state, deal(0), 'NOT_DEALER');
    expectRejected(state, deal(2), 'NOT_DEALER');
    expectRejected(state, { type: 'deal', playerId: 'nobody' }, 'UNKNOWN_PLAYER');
    expect(act(state, deal(1)).state.phase).toBe('awaitingDraw');
  });

  it('cannot deal while a round is in progress', () => {
    const dealt = act(table({ players: 3 }), deal(0)).state;
    expectRejected(dealt, deal(0), 'WRONG_PHASE');
  });

  it('rules: deals 3 cards to each player, flips 1 face up, and leaves the rest face down', () => {
    const { state, events } = act(table({ players: 5 }), deal(0));
    for (const p of state.players) expect(p.hand).toHaveLength(3);
    expect(state.round?.discard).toHaveLength(1);
    expect(state.round?.stock).toHaveLength(52 - 15 - 1);
    expect(state.roundNumber).toBe(1);
    expect(events[0]).toMatchObject({ type: 'dealt', roundNumber: 1, dealerId: id(0) });
  });

  it('rules: deals one card at a time, clockwise, starting left of the dealer', () => {
    // Dealer is seat 2 of 4, so the order is seats 3, 0, 1, 2, repeated three times.
    const state = table({ players: 4, dealerSeat: 2 });
    const order = [3, 0, 1, 2];
    const sequence = cards('AS 2S 3S 4S 5S 6S 7S 8S 9S 10S JS QS KS');
    const rest = cards(
      'AH 2H 3H 4H 5H 6H 7H 8H 9H 10H JH QH KH AD 2D 3D 4D 5D 6D 7D 8D 9D 10D JD QD KD AC 2C 3C 4C 5C 6C 7C 8C 9C 10C JC QC KC',
    );
    // Top of the deck is the last element.
    const deck = [...rest, ...[...sequence].reverse()];
    const rigged = rigDealFromDeck(state, deck);
    order.forEach((seat, i) => {
      const hand = rigged.players[seat]?.hand.map(cardId);
      expect(hand).toEqual([sequence[i], sequence[i + 4], sequence[i + 8]].map((c) => cardId(c!)));
    });
    expect(rigged.round?.discard.map(cardId)).toEqual(['KS']);
  });

  it('rules: play begins with the player left of the dealer', () => {
    expect(act(table({ players: 4, dealerSeat: 2 }), deal(2)).state.round?.currentSeat).toBe(3);
    expect(act(table({ players: 4, dealerSeat: 3 }), deal(3)).state.round?.currentSeat).toBe(0);
  });

  it('skips players who are out when dealing and choosing the first player', () => {
    const state = table({
      players: 4,
      dealerSeat: 0,
      chips: [3, 0, 3, 3],
      status: ['active', 'eliminated', 'active', 'active'],
    });
    const dealt = act(state, deal(0)).state;
    expect(dealt.players.map((p) => p.hand.length)).toEqual([3, 0, 3, 3]);
    expect(dealt.round?.currentSeat).toBe(2);
  });
});

describe('Scit Scat on the deal (decision 2)', () => {
  it('a dealt 31 ends the round at once and everyone else pays', () => {
    const state = table({ players: 3 });
    const after = rigDeal(state, ['2S 3S 4S', 'AH KH QH', '5D 6D 7D']);
    expect(after.phase).toBe('awaitingDeal');
    expect(chipsOf(after)).toEqual([2, 3, 2]);
    expect(after.pot).toBe(2);
    expect(after.lastRound).toMatchObject({
      endReason: 'scitScat',
      dealtScitScat: true,
      scitScatPlayerIds: [id(1)],
      loserIds: [id(0), id(2)],
      paidIds: [id(0), id(2)],
      doOver: false,
    });
    expect(after.dealerSeat).toBe(1); // the deal moves on as usual
  });

  it('several players dealt 31 tie: none of them pays, everyone else does', () => {
    const state = table({ players: 4 });
    const after = rigDeal(state, ['AS KS QS', '2H 3H 4H', 'AD KD JD', '5C 6C 7C']);
    expect(after.lastRound?.scitScatPlayerIds).toEqual([id(0), id(2)]);
    expect(chipsOf(after)).toEqual([3, 2, 3, 2]);
  });

  it('a dealt 31 eliminates other players who are on Grace', () => {
    const state = table({ players: 3, chips: [0, 3, 1] });
    const after = rigDeal(state, ['2S 3S 4S', 'AH KH QH', '5D 6D 7D']);
    expect(statusOf(after)).toEqual(['eliminated', 'active', 'active']);
    expect(chipsOf(after)).toEqual([0, 3, 0]);
  });

  it('decision 14: if every remaining player is dealt 31, the round is a do-over and the deal passes on', () => {
    const state = table({ players: 2, dealerSeat: 1 });
    const after = rigDeal(state, ['AS KS QS', 'AH KH QH']);
    expect(after.phase).toBe('awaitingDeal');
    expect(after.dealerSeat).toBe(0);
    expect(chipsOf(after)).toEqual([3, 3]);
    expect(after.lastRound).toMatchObject({ doOver: true, loserIds: [], paidIds: [] });
  });
});

/** Deal from a specific deck (top card = last element) via the test hook. */
function rigDealFromDeck(state: GameState, deck: Card[]): GameState {
  const result = dealWithDeck(state, deck, rng);
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
}
