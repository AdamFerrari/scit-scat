import { cardId, createDeck } from './cards.ts';
import { type GameState, HAND_SIZE } from './types.ts';

/**
 * Structural checks that must hold after every action. Returns a list of violations (empty when
 * the state is consistent). Used by property tests and the simulator.
 */
export function checkInvariants(state: GameState): string[] {
  const problems: string[] = [];
  const { players, round: r, phase } = state;
  const active = players.filter((p) => p.status === 'active');

  // Chips are never created or destroyed.
  const chips = players.reduce((sum, p) => sum + p.chips, 0) + state.pot;
  if (chips !== state.totalChips)
    problems.push(`chips+pot is ${chips}, expected ${state.totalChips}`);
  for (const p of players) {
    if (p.chips < 0) problems.push(`${p.id} has negative chips`);
    if (p.status !== 'active' && p.chips !== 0) {
      problems.push(`${p.id} is ${p.status} but holds ${p.chips} chips`);
    }
    if (p.status !== 'active' && p.hand.length > 0) problems.push(`${p.id} is out but holds cards`);
  }

  if (phase === 'awaitingDraw' || phase === 'awaitingDiscard') {
    if (!r) return [...problems, `phase ${phase} has no round`];

    // All 52 cards are accounted for exactly once.
    const all = [...r.stock, ...r.discard, ...players.flatMap((p) => p.hand)].map(cardId);
    if (all.length !== 52) problems.push(`${all.length} cards in play, expected 52`);
    if (new Set(all).size !== all.length) problems.push('a card appears more than once');
    const deck = new Set(createDeck().map(cardId));
    if (all.some((id) => !deck.has(id))) problems.push('an unknown card is in play');

    // The pile can be briefly empty after someone takes its only card, but never at a draw.
    if (phase === 'awaitingDraw' && r.discard.length === 0) {
      problems.push('discard pile is empty when a player must draw');
    }
    if (players[r.currentSeat]?.status !== 'active') problems.push('current player is not active');
    if (active.length < 2) problems.push('a round is in progress with fewer than 2 players');

    for (const [seat, p] of players.entries()) {
      if (p.status !== 'active') continue;
      const expected =
        phase === 'awaitingDiscard' && seat === r.currentSeat ? HAND_SIZE + 1 : HAND_SIZE;
      if (p.hand.length !== expected) {
        problems.push(`${p.id} holds ${p.hand.length} cards, expected ${expected}`);
      }
    }
    if (phase === 'awaitingDiscard' && !r.drawnCard)
      problems.push('no drawn card while discarding');
  } else {
    if (r) problems.push(`phase ${phase} should have no round`);
    if (players.some((p) => p.hand.length > 0)) problems.push(`cards held during ${phase}`);
  }

  if (phase === 'awaitingDeal') {
    if (players[state.dealerSeat]?.status !== 'active') problems.push('dealer is not active');
    if (active.length < 2) problems.push('waiting to deal with fewer than 2 players');
  }

  if (phase === 'gameOver') {
    if (state.cancelled) {
      if (state.winnerId !== null) problems.push('cancelled game has a winner');
    } else {
      if (active.length !== 1) problems.push(`game over with ${active.length} players left`);
      if (state.winnerId !== active[0]?.id) problems.push('winner is not the last player standing');
      if (state.pot !== 0) problems.push('pot was not paid to the winner');
    }
  } else if (state.winnerId !== null) {
    problems.push('winner set before the game is over');
  }

  return problems;
}
