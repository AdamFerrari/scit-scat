import { describe, expect, it } from 'vitest';
import { cardId } from './cards.ts';
import {
  act,
  chipsOf,
  deal,
  drawDiscard,
  drawStock,
  eventTypes,
  expectRejected,
  id,
  kick,
  knock,
  midRound,
  passTurn,
  resign,
  statusOf,
  table,
} from './test/fixtures.ts';

const start = () =>
  midRound({
    players: 4,
    chips: [3, 2, 1, 3],
    hands: ['2S 3S 4S', '2H 3H 4H', '2D 3D 4D', '2C 3C 4C'],
    discard: '9C KC',
    stock: '5H',
    currentSeat: 1,
  });

describe('resigning or being kicked during a round (goals, decisions 18 and 20)', () => {
  it("the player's chips go into the pot and their cards go under the discard pile", () => {
    const { state, events } = act(start(), resign(2));
    expect(statusOf(state)).toEqual(['active', 'active', 'resigned', 'active']);
    expect(chipsOf(state)).toEqual([3, 2, 0, 3]);
    expect(state.pot).toBe(1);
    expect(state.players[2]?.hand).toEqual([]);
    expect(state.round?.discard.map(cardId)).toEqual(['2D', '3D', '4D', '9C', 'KC']);
    expect(events).toEqual([
      { type: 'playerRemoved', playerId: id(2), reason: 'resigned', chipsToPot: 1 },
    ]);
  });

  it('a kicked player is marked as kicked', () => {
    const { state, events } = act(start(), kick(0));
    expect(statusOf(state)[0]).toBe('kicked');
    expect(events[0]).toMatchObject({ reason: 'kicked', chipsToPot: 3 });
  });

  it("someone else's turn carries on undisturbed", () => {
    const state = act(start(), resign(3)).state;
    expect(state.phase).toBe('awaitingDraw');
    expect(state.round?.currentSeat).toBe(1);
  });

  it('if it was their turn, play moves to the next player', () => {
    const state = act(start(), resign(1)).state;
    expect(state.round?.currentSeat).toBe(2);
    expect(state.phase).toBe('awaitingDraw');
  });

  it('decision 20: mid-turn, all 4 cards go under the discard pile and play moves on', () => {
    const drawn = act(start(), drawDiscard(1)).state;
    const { state } = act(drawn, kick(1));
    expect(state.round?.discard.map(cardId)).toEqual(['2H', '3H', '4H', 'KC', '9C']);
    expect(state.round?.drawnCard).toBeNull();
    expect(state.round?.currentSeat).toBe(2);
    expect(state.phase).toBe('awaitingDraw');
  });

  it('play skips them from then on', () => {
    let state = act(start(), resign(2)).state;
    state = passTurn(state, 1);
    expect(state.round?.currentSeat).toBe(3);
  });

  it('they can no longer act', () => {
    const state = act(start(), resign(1)).state;
    expectRejected(state, drawStock(1), 'PLAYER_NOT_ACTIVE');
    expectRejected(state, resign(1), 'PLAYER_NOT_ACTIVE');
  });

  it('if the knocker leaves, the round ends when play reaches their seat', () => {
    let state = act(start(), knock(1)).state; // seats 2, 3, 0 still to play
    state = act(state, resign(1)).state;
    state = passTurn(state, 2);
    state = passTurn(state, 3);
    expect(state.phase).toBe('awaitingDraw');
    const { state: after } = act(act(state, drawStock(0)).state, {
      type: 'discard',
      playerId: id(0),
      card: { rank: '2', suit: 'S' },
    });
    expect(after.phase).toBe('awaitingDeal');
    expect(after.lastRound?.endReason).toBe('knock');
    expect(after.lastRound?.hands.map((h) => h.playerId)).toEqual([id(0), id(2), id(3)]);
  });

  it('if the last player to act after a knock leaves, the round ends', () => {
    let state = act(start(), knock(1)).state;
    state = passTurn(state, 2);
    state = passTurn(state, 3);
    expect(state.round?.currentSeat).toBe(0);
    const { state: after, events } = act(state, resign(0));
    expect(eventTypes(events)).toEqual(['playerRemoved', 'roundEnded']);
    expect(after.phase).toBe('awaitingDeal');
  });

  it("the last player standing wins the pot, including the leaver's chips", () => {
    const state = midRound({
      players: 2,
      chips: [1, 2],
      pot: 3,
      hands: ['2S 3S 4S', '2H 3H 4H'],
      currentSeat: 0,
    });
    const { state: after, events } = act(state, resign(1));
    expect(after.phase).toBe('gameOver');
    expect(after.winnerId).toBe(id(0));
    expect(chipsOf(after)).toEqual([6, 0]);
    expect(events.at(-1)).toEqual({ type: 'gameOver', winnerId: id(0), potWon: 5 });
  });
});

describe('leaving between rounds', () => {
  it('if the next dealer leaves, the deal passes to the next active player', () => {
    const state = table({ players: 3, dealerSeat: 1 });
    const after = act(state, resign(1)).state;
    expect(after.dealerSeat).toBe(2);
    expectRejected(after, deal(1), 'PLAYER_NOT_ACTIVE');
    expect(act(after, deal(2)).state.phase).toBe('awaitingDraw');
  });

  it('anyone else leaving leaves the dealer alone', () => {
    const after = act(table({ players: 3, dealerSeat: 1 }), kick(0)).state;
    expect(after.dealerSeat).toBe(1);
  });
});

describe('cancelling (decision 7)', () => {
  it('ends the game immediately with no winner', () => {
    const { state, events } = act(start(), { type: 'cancel' });
    expect(state.phase).toBe('gameOver');
    expect(state.cancelled).toBe(true);
    expect(state.winnerId).toBeNull();
    expect(state.round).toBeNull();
    expect(events).toEqual([{ type: 'gameCancelled' }]);
    expectRejected(state, drawStock(1), 'GAME_OVER');
  });
});
