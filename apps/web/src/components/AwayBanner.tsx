import type { GameView } from '@scit-scat/engine';
import type { TableState } from '@scit-scat/protocol';
import { useConnection } from '../store/context.tsx';
import { ConfirmButton } from './Confirm.tsx';

/**
 * Decision 21: there's no turn timer, so when the player whose turn it is has disconnected,
 * everyone is told who play is waiting for, and the host can remove them.
 */
export function AwayBanner({ table, game }: { table: TableState; game: GameView }) {
  const connection = useConnection();
  const current = game.players.find((p) => p.id === game.currentPlayerId);
  if (!current || current.id === game.you?.id) return null;
  if (game.phase !== 'awaitingDraw' && game.phase !== 'awaitingDiscard') return null;
  const member = table.members.find((m) => m.id === current.id);
  if (member?.connected !== false) return null;

  return (
    <div className="banner banner--warning away" role="status">
      <span>Waiting for {current.name} (disconnected)</span>
      {table.youAreCreator && (
        <ConfirmButton
          className="button button--small button--secondary"
          question={`Remove ${current.name} from the game? Their chips go into the pot.`}
          confirmLabel="Remove"
          onConfirm={() => void connection.kick(current.id)}
        >
          Remove
        </ConfirmButton>
      )}
    </div>
  );
}
