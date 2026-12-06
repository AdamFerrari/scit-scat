import type { GameView } from '@scit-scat/engine';
import { useConnection, useSnapshot } from '../store/context.tsx';
import { Card, CardBack, shortLabel } from './Card.tsx';

/**
 * The face-down unplayed pile and the face-up discard pile. On your turn you take a card by
 * tapping the pile you want: both piles light up, and a prompt says so.
 */
export function Piles({ game }: { game: GameView }) {
  const connection = useConnection();
  const { busy } = useSnapshot();
  const legal = game.you?.legalActions ?? [];
  const canDraw = legal.includes('drawStock');
  const canKnock = legal.includes('knock');

  return (
    <div className="piles-area">
      <div className="piles">
        <figure className="pile">
          <CardBack
            label={canDraw ? 'Take unplayed card' : `Unplayed pile, ${game.stockCount} cards`}
            onSelect={canDraw ? () => void connection.drawStock() : undefined}
            disabled={busy}
          />
          <figcaption>Unplayed · {game.stockCount}</figcaption>
        </figure>
        <figure className="pile">
          {game.discardTop ? (
            <Card
              card={game.discardTop}
              label={canDraw ? `Take discard (${shortLabel(game.discardTop)})` : undefined}
              onSelect={canDraw ? () => void connection.drawDiscard() : undefined}
              disabled={busy}
            />
          ) : (
            <span className="card card--empty" aria-label="Discard pile is empty" role="img" />
          )}
          <figcaption>Discard</figcaption>
        </figure>
      </div>
      {canDraw && (
        <p className="piles__prompt" aria-live="polite">
          {canKnock ? 'Select a card or knock' : 'Select a card'}
        </p>
      )}
    </div>
  );
}
