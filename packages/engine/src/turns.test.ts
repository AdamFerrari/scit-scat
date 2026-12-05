import { describe, expect, it } from 'vitest';
import { cardId } from './cards.ts';
import {
  act,
  discard,
  drawDiscard,
  drawStock,
  eventTypes,
  expectRejected,
  id,
  knock,
  midRound,
  passTurn,
  play,
} from './test/fixtures.ts';

// Three players, dealer seat 0, seat 1 to play. Nobody is close to 31.
const start = () =>
  midRound({
    players: 3,
    hands: ['2S 3S 4S', '2H 3H 4H', '2D 3D 4D'],
    discard: '9C KC',
    stock: '5H 6H',
  });

describe('taking the top discard (rules option 1)', () => {
  it('takes the face-up card, then discards any one of the 4 cards', () => {
    const { state, events } = play(start(), [drawDiscard(1), discard(1, '2H')]);
    expect(state.players[1]?.hand.map(cardId)).toEqual(['3H', '4H', 'KC']);
    expect(state.round?.discard.map(cardId)).toEqual(['9C', '2H']);
    expect(state.round?.currentSeat).toBe(2);
    expect(events).toEqual([
      { type: 'drew', playerId: id(1), source: 'discard', card: { rank: 'K', suit: 'C' } },
      { type: 'discarded', playerId: id(1), card: { rank: '2', suit: 'H' } },
    ]);
  });

  it('may throw back the card just taken', () => {
    const { state } = play(start(), [drawDiscard(1), discard(1, 'KC')]);
    expect(state.players[1]?.hand.map(cardId)).toEqual(['2H', '3H', '4H']);
    expect(state.round?.discard.at(-1)).toEqual({ rank: 'K', suit: 'C' });
  });
});

describe('taking the top unplayed card (rules option 2)', () => {
  it('takes the top of the stock without revealing it to others', () => {
    const { state, events } = act(start(), drawStock(1));
    expect(state.phase).toBe('awaitingDiscard');
    expect(state.round?.drawnCard).toEqual({ rank: '5', suit: 'H' });
    expect(state.players[1]?.hand).toHaveLength(4);
    expect(events).toEqual([{ type: 'drew', playerId: id(1), source: 'stock' }]);
  });

  it('may discard the card just drawn, which becomes the face-up discard', () => {
    const { state } = play(start(), [drawStock(1), discard(1, '5H')]);
    expect(state.players[1]?.hand.map(cardId)).toEqual(['2H', '3H', '4H']);
    expect(state.round?.discard.at(-1)).toEqual({ rank: '5', suit: 'H' });
  });

  it('decision 1: an empty stock is rebuilt from the discard pile, keeping its top card', () => {
    let state = start();
    const r = state.round!;
    // Move all of the stock except one card to the bottom of the discard pile.
    state = {
      ...state,
      round: { ...r, discard: [...r.stock.slice(0, -1), ...r.discard], stock: r.stock.slice(-1) },
    };
    state = passTurn(state, 1); // takes the last stock card
    expect(state.round?.stock).toHaveLength(0);
    const topBefore = state.round?.discard.at(-1);
    const pileSize = state.round?.discard.length ?? 0;

    const { state: after, events } = act(state, drawStock(2));
    expect(eventTypes(events)).toEqual(['stockReshuffled', 'drew']);
    expect(events[0]).toEqual({ type: 'stockReshuffled', cardCount: pileSize - 1 });
    expect(after.round?.discard).toEqual([topBefore]);
    expect(after.round?.stock).toHaveLength(pileSize - 2);
  });
});

describe('turn order and legality', () => {
  it('rules: play passes clockwise', () => {
    let state = start();
    for (const seat of [1, 2, 0, 1]) {
      expect(state.round?.currentSeat).toBe(seat);
      state = passTurn(state, seat);
    }
  });

  it('rejects moves by anyone but the current player', () => {
    const state = start();
    expectRejected(state, drawStock(0), 'NOT_YOUR_TURN');
    expectRejected(state, drawDiscard(2), 'NOT_YOUR_TURN');
    expectRejected(state, knock(2), 'NOT_YOUR_TURN');
  });

  it('must draw before discarding, and discard before drawing again', () => {
    const state = start();
    expectRejected(state, discard(1, '2H'), 'WRONG_PHASE');
    const drawn = act(state, drawStock(1)).state;
    expectRejected(drawn, drawStock(1), 'WRONG_PHASE');
    expectRejected(drawn, drawDiscard(1), 'WRONG_PHASE');
    expectRejected(drawn, knock(1), 'WRONG_PHASE');
  });

  it('can only discard a card in hand', () => {
    const drawn = act(start(), drawStock(1)).state;
    expectRejected(drawn, discard(1, 'AS'), 'CARD_NOT_IN_HAND');
  });

  it('skips players who are out', () => {
    let state = midRound({
      players: 4,
      hands: ['2S 3S 4S', '', '2D 3D 4D', '2C 3C 4C'],
      status: ['active', 'eliminated', 'active', 'active'],
      chips: [3, 0, 3, 3],
      currentSeat: 0,
    });
    state = passTurn(state, 0);
    expect(state.round?.currentSeat).toBe(2);
  });

  it('rejects unknown players', () => {
    expectRejected(start(), { type: 'drawStock', playerId: 'ghost' }, 'UNKNOWN_PLAYER');
  });
});

describe('knocking (rules option 3)', () => {
  it("decision 5: is allowed on a player's first turn, and ends that turn", () => {
    const { state, events } = act(start(), knock(1));
    expect(state.round?.knockerSeat).toBe(1);
    expect(state.round?.currentSeat).toBe(2);
    expect(events).toEqual([{ type: 'knocked', playerId: id(1) }]);
  });

  it('rules: everyone else gets one more turn, then the round ends without the knocker playing again', () => {
    let state = act(start(), knock(1)).state;
    state = passTurn(state, 2);
    expect(state.round?.currentSeat).toBe(0);
    const drawn = act(state, drawStock(0)).state;
    const { state: after, events } = act(drawn, {
      type: 'discard',
      playerId: id(0),
      card: drawn.round!.drawnCard!,
    });
    expect(eventTypes(events)).toEqual(['discarded', 'roundEnded']);
    expect(after.phase).toBe('awaitingDeal');
    expect(after.lastRound?.endReason).toBe('knock');
  });

  it('rules: only one knock per round', () => {
    const state = act(start(), knock(1)).state;
    expectRejected(state, knock(2), 'ALREADY_KNOCKED');
  });

  it('a knock resets for the next round', () => {
    let state = act(start(), knock(1)).state;
    state = passTurn(state, 2);
    state = passTurn(state, 0);
    expect(state.phase).toBe('awaitingDeal');
    state = act(state, { type: 'deal', playerId: id(state.dealerSeat) }).state;
    expect(state.round?.knockerSeat).toBeNull();
  });
});
