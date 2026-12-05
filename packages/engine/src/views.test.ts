import { describe, expect, it } from 'vitest';
import { cardId } from './cards.ts';
import { describeEvent } from './describe.ts';
import { legalActions, publicView, viewFor } from './views.ts';
import { act, drawStock, id, knock, midRound, table } from './test/fixtures.ts';

const start = () =>
  midRound({
    players: 3,
    chips: [3, 0, 2],
    pot: 4,
    dealerSeat: 0,
    hands: ['2S 3S 4S', 'AH KH 4H', '2D 3D 4D'],
    discard: '9C KC',
    stock: '5H',
    currentSeat: 1,
  });

describe('viewFor', () => {
  it('shows your own hand and score, and only card counts for others', () => {
    const view = viewFor(start(), id(1));
    expect(view.you?.hand.map(cardId)).toEqual(['AH', 'KH', '4H']);
    expect(view.you?.score).toBe(25);
    expect(view.players.map((p) => p.cardCount)).toEqual([3, 3, 3]);
    expect(JSON.stringify(view)).not.toContain('"suit":"S"');
    expect(JSON.stringify(view)).not.toContain('"suit":"D"');
  });

  it('shows the top discard but not the cards beneath it or the stock', () => {
    const view = viewFor(start(), id(0));
    expect(view.discardTop).toEqual({ rank: 'K', suit: 'C' });
    expect(view.discardCount).toBe(2);
    expect(view.stockCount).toBe(52 - 9 - 2);
    expect(JSON.stringify(view)).not.toContain('"rank":"9","suit":"C"');
    expect(JSON.stringify(view)).not.toContain('"rank":"5","suit":"H"');
  });

  it('shows table state: chips, Grace, pot, dealer, whose turn, and the knocker', () => {
    const view = viewFor(act(start(), knock(1)).state, id(0));
    expect(view.pot).toBe(4);
    expect(view.players.map((p) => p.chips)).toEqual([3, 0, 2]);
    expect(view.players.map((p) => p.onGrace)).toEqual([false, true, false]);
    expect(view.dealerId).toBe(id(0));
    expect(view.currentPlayerId).toBe(id(2));
    expect(view.knockerId).toBe(id(1));
    expect(view.players.map((p) => p.isKnocker)).toEqual([false, true, false]);
  });

  it('shows the drawn card only to the player who drew it', () => {
    const state = act(start(), drawStock(1)).state;
    expect(viewFor(state, id(1)).you?.drawnCard).toEqual({ rank: '5', suit: 'H' });
    expect(viewFor(state, id(0)).you?.drawnCard).toBeNull();
    expect(JSON.stringify(viewFor(state, id(0)))).not.toContain('"rank":"5","suit":"H"');
    expect(JSON.stringify(publicView(state))).not.toContain('"rank":"5","suit":"H"');
  });

  it('gives spectators no hand at all', () => {
    expect(viewFor(start(), 'stranger').you).toBeNull();
    expect(publicView(start()).you).toBeNull();
  });

  it('views are copies: changing one does not change the game', () => {
    const state = start();
    const view = viewFor(state, id(1));
    view.you?.hand.pop();
    expect(state.players[1]?.hand).toHaveLength(3);
  });
});

describe('legalActions', () => {
  it('lists the moves for the player whose turn it is, and nothing for others', () => {
    const state = start();
    expect(legalActions(state, id(1))).toEqual(['drawDiscard', 'drawStock', 'knock']);
    expect(legalActions(state, id(0))).toEqual([]);
    expect(legalActions(act(state, drawStock(1)).state, id(1))).toEqual(['discard']);
    expect(legalActions(act(state, knock(1)).state, id(2))).toEqual(['drawDiscard', 'drawStock']);
  });

  it('only the dealer can deal between rounds', () => {
    const state = table({ players: 3, dealerSeat: 2 });
    expect(legalActions(state, id(2))).toEqual(['deal']);
    expect(legalActions(state, id(0))).toEqual([]);
  });
});

describe('describeEvent', () => {
  it('writes readable action-feed lines', () => {
    const nameOf = (playerId: string) => ({ p1: 'Ann', p2: 'Bob' })[playerId] ?? playerId;
    expect(describeEvent({ type: 'drew', playerId: 'p2', source: 'stock' }, nameOf)).toBe(
      'Bob took the top unplayed card',
    );
    expect(
      describeEvent({ type: 'discarded', playerId: 'p1', card: { rank: '9', suit: 'C' } }, nameOf),
    ).toBe('Ann discarded 9♣');
    expect(describeEvent({ type: 'knocked', playerId: 'p1' }, nameOf)).toBe('Ann knocked!');
  });
});
