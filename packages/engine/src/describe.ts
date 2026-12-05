import { formatCard } from './cards.ts';
import type { GameEvent } from './types.ts';

/**
 * One-line, human-readable description of a public event, for the action feed and logs.
 * `nameOf` maps a player id to a display name.
 */
export function describeEvent(event: GameEvent, nameOf: (id: string) => string): string {
  switch (event.type) {
    case 'gameStarted':
      return `Game started. Seats: ${event.seatOrder.map(nameOf).join(', ')}. ${nameOf(event.dealerId)} deals first.`;
    case 'dealt':
      return `Round ${event.roundNumber}: ${nameOf(event.dealerId)} dealt. ${formatCard(event.discardTop)} is face up.`;
    case 'drew':
      return event.source === 'discard'
        ? `${nameOf(event.playerId)} took ${formatCard(event.card)} from the discard pile`
        : `${nameOf(event.playerId)} took the top unplayed card`;
    case 'discarded':
      return `${nameOf(event.playerId)} discarded ${formatCard(event.card)}`;
    case 'knocked':
      return `${nameOf(event.playerId)} knocked!`;
    case 'stockReshuffled':
      return `The unplayed pile ran out; ${event.cardCount} discards were shuffled into a new pile`;
    case 'scitScat':
      return `SCIT SCAT! ${event.playerIds.map(nameOf).join(' and ')}${event.dealt ? ' (dealt)' : ''}`;
    case 'roundEnded': {
      const r = event.result;
      const scores = r.hands.map((h) => `${nameOf(h.playerId)} ${h.score}`).join(', ');
      if (r.doOver) return `Round ${r.roundNumber} is a do-over (${scores})`;
      const parts = [`Round ${r.roundNumber} over (${scores})`];
      if (r.paidIds.length) parts.push(`paid a chip: ${r.paidIds.map(nameOf).join(', ')}`);
      if (r.eliminatedIds.length) parts.push(`out: ${r.eliminatedIds.map(nameOf).join(', ')}`);
      return parts.join('. ');
    }
    case 'playerRemoved':
      return `${nameOf(event.playerId)} ${event.reason === 'kicked' ? 'was removed from' : 'resigned from'} the game`;
    case 'gameOver':
      return `${nameOf(event.winnerId)} wins the game and the pot of ${event.potWon}!`;
    case 'gameCancelled':
      return 'The game was cancelled';
  }
}
