import type { GameView } from '@scit-scat/engine';
import { useConnection, useSnapshot } from '../store/context.tsx';
import { useCountdown } from './useCountdown.ts';

/**
 * Between rounds: the dealer's Deal button, and the auto-deal countdown for everyone. In single
 * player, when a bot is the dealer, you can tell it to deal now rather than wait.
 */
export function DealPrompt({
  game,
  autoDealAt,
  singlePlayer = false,
}: {
  game: GameView;
  autoDealAt: number | null;
  singlePlayer?: boolean;
}) {
  const connection = useConnection();
  const { busy, clockOffset } = useSnapshot();
  const seconds = useCountdown(autoDealAt, clockOffset);
  const dealer = game.players.find((p) => p.id === game.dealerId);
  const youDeal = game.you?.legalActions.includes('deal') ?? false;
  const countdown = seconds !== null && (
    <span className="countdown"> · auto-deal in {seconds}s</span>
  );

  if (youDeal) {
    return (
      <div className="deal-prompt">
        <button
          type="button"
          className="button button--primary button--big"
          disabled={busy}
          onClick={() => void connection.deal()}
        >
          Deal
        </button>
        <p className="muted">
          {game.roundNumber === 0 ? "You're the first dealer" : "It's your deal"}
          {countdown}
        </p>
      </div>
    );
  }
  const botDeals = singlePlayer && game.you?.status === 'active' && dealer !== undefined;
  return (
    <div className="deal-prompt">
      <div className="deal-prompt__waiting">
        <p>
          Waiting for <strong>{dealer?.name ?? 'the dealer'}</strong> to deal{countdown}
        </p>
        {botDeals && (
          <button
            type="button"
            className="button button--small button--primary"
            disabled={busy}
            onClick={() => void connection.deal()}
          >
            Deal now
          </button>
        )}
      </div>
    </div>
  );
}
