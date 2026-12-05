import type { GameView } from '@scit-scat/engine';
import { useConnection, useSnapshot } from '../store/context.tsx';
import { Card, CardBack, shortLabel } from './Card.tsx';

/**
 * The face-down unplayed pile and the face-up discard pile. On your turn, each has a Take button
 * right underneath it.
 */
export function Piles({ game }: { game: GameView }) {
  const connection = useConnection();
  const { busy } = useSnapshot();
  const canDraw = game.you?.legalActions.includes('drawStock') ?? false;

  return (
    <div className={`piles${canDraw ? ' piles--your-turn' : ''}`}>
      <figure className="pile">
        <CardBack label={`Unplayed pile, ${game.stockCount} cards`} />
        <figcaption>Unplayed · {game.stockCount}</figcaption>
        {canDraw && (
          <button
            type="button"
            className="button button--primary button--small pile__take"
            aria-label="Take unplayed card"
            disabled={busy}
            onClick={() => void connection.drawStock()}
          >
            Take
          </button>
        )}
      </figure>
      <figure className="pile">
        {game.discardTop ? (
          <Card card={game.discardTop} />
        ) : (
          <span className="card card--empty" aria-label="Discard pile is empty" role="img" />
        )}
        <figcaption>Discard</figcaption>
        {canDraw && (
          <button
            type="button"
            className="button button--primary button--small pile__take"
            aria-label={
              game.discardTop ? `Take discard (${shortLabel(game.discardTop)})` : 'Take discard'
            }
            disabled={busy || !game.discardTop}
            onClick={() => void connection.drawDiscard()}
          >
            Take
          </button>
        )}
      </figure>
    </div>
  );
}
