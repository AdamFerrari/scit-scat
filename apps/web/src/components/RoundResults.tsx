import type { GameView, RoundResult } from '@scit-scat/engine';
import { Card } from './Card.tsx';

function outcome(result: RoundResult, playerId: string): { text: string; tone: string } | null {
  if (result.scitScatPlayerIds.includes(playerId)) return { text: 'Scit Scat!', tone: 'win' };
  if (result.eliminatedIds.includes(playerId)) return { text: 'Out', tone: 'out' };
  if (result.paidIds.includes(playerId)) return { text: '−1 chip', tone: 'lose' };
  return null;
}

/** Every hand and score from the round just played, with the losers highlighted. */
export function RoundResults({ game }: { game: GameView }) {
  const result = game.lastRound;
  if (!result) return null;
  const nameOf = (id: string) => game.players.find((p) => p.id === id)?.name ?? 'Someone';

  let heading = `Round ${result.roundNumber} results`;
  if (result.endReason === 'scitScat') {
    heading = `Scit Scat${result.dealtScitScat ? ' on the deal' : ''} by ${result.scitScatPlayerIds.map(nameOf).join(' and ')}!`;
  }

  return (
    <section className="results" aria-label="Round results">
      <h2 className="results__heading">{heading}</h2>
      {result.doOver && <p className="results__note">Do-over: nobody pays this round.</p>}
      <ul className="results__list">
        {result.hands.map((h) => {
          const o = outcome(result, h.playerId);
          const lost = result.loserIds.includes(h.playerId);
          return (
            <li key={h.playerId} className={`results__row${lost ? ' results__row--lost' : ''}`}>
              <span className="results__name">{nameOf(h.playerId)}</span>
              <span className="results__cards">
                {h.hand.map((c) => (
                  <Card key={`${c.rank}${c.suit}`} card={c} size="small" />
                ))}
              </span>
              <span className="results__score">{h.score}</span>
              <span className={`results__outcome results__outcome--${o?.tone ?? 'none'}`}>
                {o?.text ?? ''}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
