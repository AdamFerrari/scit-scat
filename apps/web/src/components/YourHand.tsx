import { useState } from 'react';
import { cardId, type GameView } from '@scit-scat/engine';
import { useConnection, useSnapshot } from '../store/context.tsx';
import { Card, shortLabel } from './Card.tsx';

/**
 * Your cards and, on your turn, Knock (the Take buttons sit under the piles, see Piles.tsx);
 * then choose a card to throw away. Remount with a new key each game version to reset the choice.
 */
export function YourHand({ game }: { game: GameView }) {
  const connection = useConnection();
  const { busy } = useSnapshot();
  const [selected, setSelected] = useState<string | null>(null);
  const you = game.you;
  if (!you) return null;

  if (you.status !== 'active') {
    return (
      <section className="hand hand--watching" aria-label="Your hand">
        <p>You're out of this game. You can keep watching.</p>
      </section>
    );
  }

  const legal = you.legalActions;
  const choosingDiscard = legal.includes('discard');
  const selectedCard = you.hand.find((c) => cardId(c) === selected) ?? null;
  const current = game.players.find((p) => p.id === game.currentPlayerId);

  let prompt: string;
  if (choosingDiscard) prompt = 'Choose a card to throw away';
  else if (legal.includes('drawStock')) {
    prompt = legal.includes('knock')
      ? 'Your turn: take a card, or knock'
      : 'Your turn: take a card';
  } else if (current) {
    prompt =
      game.phase === 'awaitingDiscard'
        ? `${current.name} is choosing a discard…`
        : `Waiting for ${current.name}…`;
  } else prompt = '';

  return (
    <section className={`hand${legal.length ? ' hand--active' : ''}`} aria-label="Your hand">
      <p className="hand__prompt" aria-live="polite">
        {prompt}
      </p>
      <div className="hand__cards">
        {you.hand.map((card) => {
          const id = cardId(card);
          return (
            <Card
              key={id}
              card={card}
              isNew={you.drawnCard !== null && cardId(you.drawnCard) === id}
              selected={selected === id}
              onSelect={
                choosingDiscard ? () => setSelected(selected === id ? null : id) : undefined
              }
              disabled={busy}
            />
          );
        })}
      </div>
      <p className="hand__score">
        Your score: <strong>{you.score}</strong>
      </p>

      {legal.includes('knock') && (
        <div className="turn-buttons">
          <button
            type="button"
            className="button button--knock"
            disabled={busy}
            onClick={() => void connection.knock()}
          >
            Knock
          </button>
        </div>
      )}

      {choosingDiscard && (
        <div className="turn-buttons">
          <button
            type="button"
            className="button button--primary"
            disabled={busy || !selectedCard}
            onClick={() => selectedCard && void connection.discard(selectedCard)}
          >
            {selectedCard ? `Throw away ${shortLabel(selectedCard)}` : 'Tap a card above'}
          </button>
        </div>
      )}
    </section>
  );
}
