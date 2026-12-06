import { describe, expect, it } from 'vitest';
import { isOnGrace } from './types.ts';
import {
  act,
  cards,
  chipsOf,
  deal,
  discard,
  drawDiscard,
  drawStock,
  eventTypes,
  expectRejected,
  id,
  knock,
  midRound,
  passTurn,
  statusOf,
} from './test/fixtures.ts';

/** Knock with `knocker`, then have everyone else pass their final turn. */
function knockAndFinish(state: ReturnType<typeof midRound>, knocker: number) {
  state = act(state, knock(knocker)).state;
  for (let turns = 0; state.phase === 'awaitingDraw'; turns++) {
    if (turns >= state.players.length) throw new Error('Round did not end after a full lap');
    state = passTurn(state, state.round!.currentSeat);
  }
  return state;
}

describe('lowest score loses (rules)', () => {
  it('the single lowest hand pays one chip into the pot', () => {
    const state = midRound({
      players: 3,
      hands: ['AS KS 2H', '9H 8H 2D', '5D 6D 3C'], // 21, 17, 11
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(after.lastRound).toMatchObject({
      endReason: 'knock',
      loserIds: [id(2)],
      paidIds: [id(2)],
      eliminatedIds: [],
      doOver: false,
    });
    expect(after.lastRound?.hands.map((h) => h.score)).toEqual([21, 17, 11]);
    expect(chipsOf(after)).toEqual([3, 3, 2]);
    expect(after.pot).toBe(1);
  });

  it('everyone tied for lowest loses', () => {
    const state = midRound({
      players: 4,
      hands: ['AS KS 5H', '9H 2H 3S', '9D 2D 3C', '9C 4C 4S'], // 21, 11, 11, 13
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(after.lastRound?.loserIds).toEqual([id(1), id(2)]);
    expect(chipsOf(after)).toEqual([3, 2, 2, 3]);
    expect(after.pot).toBe(2);
  });

  it('the knocker loses too if they have the lowest hand', () => {
    const state = midRound({
      players: 2,
      hands: ['2S 3H 4D', 'AS KS QH'],
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(after.lastRound?.loserIds).toEqual([id(0)]);
  });
});

describe('Grace (rules)', () => {
  it('a player who pays their last chip goes on Grace but stays in', () => {
    const state = midRound({
      players: 2,
      chips: [3, 1],
      hands: ['AS KS 2H', '2D 3C 4H'],
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(chipsOf(after)).toEqual([3, 0]);
    expect(statusOf(after)).toEqual(['active', 'active']);
    expect(isOnGrace(after.players[1]!)).toBe(true);
  });

  it('a player on Grace who loses a round is out for good', () => {
    const state = midRound({
      players: 3,
      chips: [3, 0, 2],
      hands: ['AS KS 2H', '2D 3C 4H', '9D 8D 2C'],
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(statusOf(after)).toEqual(['active', 'eliminated', 'active']);
    expect(after.lastRound?.eliminatedIds).toEqual([id(1)]);
    expect(after.lastRound?.paidIds).toEqual([]);
  });

  it('tied losers: those with chips pay, those on Grace are eliminated', () => {
    const state = midRound({
      players: 3,
      chips: [3, 0, 2],
      hands: ['AS KS 2H', '2D 3C 4H', '2S 3H 4C'],
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(after.lastRound?.loserIds).toEqual([id(1), id(2)]);
    expect(statusOf(after)).toEqual(['active', 'eliminated', 'active']);
    expect(chipsOf(after)).toEqual([3, 0, 1]);
  });
});

describe('do-over (rules: all remaining players on Grace tie)', () => {
  it('nobody is eliminated, and the deal passes on as usual (decision 22)', () => {
    const state = midRound({
      players: 3,
      chips: [0, 0, 0],
      pot: 9,
      hands: ['2S 3H 4D', '2H 3D 4C', '2D 3C 4S'],
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(after.lastRound).toMatchObject({ doOver: true, loserIds: [], eliminatedIds: [] });
    expect(statusOf(after)).toEqual(['active', 'active', 'active']);
    expect(after.phase).toBe('awaitingDeal');
    expect(after.dealerSeat).toBe(1);
  });

  it('is not a do-over if a tied loser still has chips', () => {
    const state = midRound({
      players: 2,
      chips: [0, 1],
      pot: 5,
      hands: ['2S 3H 4D', '2H 3D 4C'],
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(after.lastRound?.doOver).toBe(false);
    expect(after.phase).toBe('gameOver');
    expect(after.winnerId).toBe(id(1));
  });
});

describe('Scit Scat during play (rules)', () => {
  it('decision 26: is declared as soon as the card is taken; everyone else pays', () => {
    const state = midRound({
      players: 3,
      hands: ['2S 3S 4S', 'AH KH 2C', '2D 3D 4D'],
      discard: 'QH',
      currentSeat: 1,
    });
    const { state: after, events } = act(state, drawDiscard(1));
    expect(eventTypes(events)).toEqual(['drew', 'discarded', 'scitScat', 'roundEnded']);
    expect(events[1]).toEqual({ type: 'discarded', playerId: id(1), card: cards('2C')[0] });
    expect(events[2]).toEqual({ type: 'scitScat', playerIds: [id(1)], dealt: false });
    expect(after.lastRound).toMatchObject({
      endReason: 'scitScat',
      dealtScitScat: false,
      scitScatPlayerIds: [id(1)],
      paidIds: [id(0), id(2)],
    });
    expect(chipsOf(after)).toEqual([2, 3, 2]);
  });

  it('decision 26: works from the unplayed pile too, keeping the 31 and not the extra card', () => {
    const state = midRound({
      players: 2,
      hands: ['2S 3S 4S', 'KS QS JS'],
      stock: 'AS',
      currentSeat: 1,
    });
    const { state: after, events } = act(state, drawStock(1));
    expect(eventTypes(events)).toEqual(['drew', 'discarded', 'scitScat', 'roundEnded']);
    // Any of the three tens could go: it's the lowest.
    expect(events[1]).toEqual({ type: 'discarded', playerId: id(1), card: cards('JS')[0] });
    const winner = after.lastRound?.hands.find((h) => h.playerId === id(1));
    expect(winner).toEqual({ playerId: id(1), hand: cards('KS QS AS'), score: 31 });
    expectRejected(after, discard(1, 'KS'), 'WRONG_PHASE');
  });

  it('a draw that does not make 31 still asks for a discard', () => {
    const state = midRound({
      players: 2,
      hands: ['2S 3S 4S', 'AH KH 2C'],
      discard: '9H',
      currentSeat: 1,
    });
    const { state: after, events } = act(state, drawDiscard(1));
    expect(eventTypes(events)).toEqual(['drew']);
    expect(after.phase).toBe('awaitingDiscard');
  });

  it('decision 3: still applies after a knock, and ends the round before the lap finishes', () => {
    let state = midRound({
      players: 4,
      hands: ['2S 3S 4S', 'AH KH 2C', '2D 3D 4D', '5C 6C 7C'],
      stock: 'QH',
      currentSeat: 0,
    });
    state = act(state, knock(0)).state;
    const { state: after } = act(state, drawStock(1));
    expect(after.phase).toBe('awaitingDeal');
    expect(after.lastRound?.endReason).toBe('scitScat');
    expect(chipsOf(after)).toEqual([2, 3, 2, 2]); // seats 2 and 3 never got their final turn
  });

  it('rules: eliminates other players on Grace', () => {
    const state = midRound({
      players: 3,
      chips: [0, 3, 1],
      hands: ['2S 3S 4S', 'AH KH 2C', '2D 3D 4D'],
      discard: 'QH',
      currentSeat: 1,
    });
    const { state: after } = act(state, drawDiscard(1));
    expect(statusOf(after)).toEqual(['eliminated', 'active', 'active']);
    expect(chipsOf(after)).toEqual([0, 3, 0]);
  });

  it('decision 4: wins the game when it eliminates everyone else', () => {
    const state = midRound({
      players: 3,
      chips: [0, 0, 0],
      pot: 9,
      hands: ['2S 3S 4S', 'AH KH 2C', '2D 3D 4D'],
      discard: 'QH',
      currentSeat: 1,
    });
    const { state: after, events } = act(state, drawDiscard(1));
    expect(after.phase).toBe('gameOver');
    expect(after.winnerId).toBe(id(1));
    expect(events.at(-1)).toEqual({ type: 'gameOver', winnerId: id(1), potWon: 9 });
  });
});

describe('dealer rotation (rules, decision 6)', () => {
  it('passes clockwise to the next active player after each round', () => {
    const state = midRound({
      players: 3,
      dealerSeat: 2,
      hands: ['AS KS 2H', '9H 8H 2D', '5D 6D 3C'],
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(after.dealerSeat).toBe(0);
  });

  it('skips a player eliminated in that round', () => {
    const state = midRound({
      players: 3,
      dealerSeat: 0,
      chips: [3, 0, 3],
      hands: ['AS KS 2H', '2D 3C 4H', '9D 8D 2C'],
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(statusOf(after)[1]).toBe('eliminated');
    expect(after.dealerSeat).toBe(2);
    expect(act(after, deal(2)).state.round?.currentSeat).toBe(0);
  });
});

describe('winning (rules)', () => {
  it('the last player standing wins and takes the whole pot', () => {
    const state = midRound({
      players: 2,
      chips: [2, 0],
      pot: 4,
      hands: ['AS KS 2H', '2D 3C 4H'],
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    expect(after.phase).toBe('gameOver');
    expect(after.winnerId).toBe(id(0));
    expect(after.pot).toBe(0);
    expect(chipsOf(after)).toEqual([6, 0]);
    expect(after.lastRound?.eliminatedIds).toEqual([id(1)]);
  });

  it('nothing can happen after the game is over', () => {
    const state = midRound({
      players: 2,
      chips: [2, 0],
      pot: 4,
      hands: ['AS KS 2H', '2D 3C 4H'],
      currentSeat: 0,
    });
    const after = knockAndFinish(state, 0);
    for (const action of [deal(0), drawStock(0), knock(0)]) {
      expectRejected(after, action, 'GAME_OVER');
    }
  });
});
