import type { TableState } from '@scit-scat/protocol';
import { useConnection, useMe } from '../store/context.tsx';
import { ConfirmButton } from './Confirm.tsx';

/** Resign, leave, and (for the host) cancel or remove players. In single player, just quit. */
export function TableMenu({ table }: { table: TableState }) {
  const connection = useConnection();
  const me = useMe();
  const playing = table.status === 'playing';
  const youArePlaying = table.game?.you?.status === 'active';
  const others = table.members.filter((m) => m.id !== me.id);

  if (table.singlePlayer) {
    return (
      <details className="menu">
        <summary className="button button--small button--secondary">Menu</summary>
        <div className="menu__panel">
          <ConfirmButton
            question="Quit this game? You can't come back to it."
            confirmLabel="Quit"
            onConfirm={() => void connection.leave()}
          >
            Quit game
          </ConfirmButton>
        </div>
      </details>
    );
  }

  return (
    <details className="menu">
      <summary className="button button--small button--secondary">Menu</summary>
      <div className="menu__panel">
        {playing && youArePlaying && (
          <ConfirmButton
            question="Resign from this game? Your chips go into the pot. You can keep watching."
            confirmLabel="Resign"
            onConfirm={() => void connection.resign()}
          >
            Resign
          </ConfirmButton>
        )}
        {/* The host stays to keep control of the table; they can resign or cancel instead. */}
        {!(playing && table.youAreCreator) && (
          <ConfirmButton
            question={
              playing && youArePlaying
                ? 'Leave the table? You will resign from the game.'
                : 'Leave the table?'
            }
            confirmLabel="Leave"
            onConfirm={() => void connection.leave()}
          >
            Leave table
          </ConfirmButton>
        )}
        {playing && table.youAreCreator && (
          <>
            <ConfirmButton
              question="Cancel the game for everyone? Nobody wins."
              confirmLabel="Cancel game"
              onConfirm={() => void connection.cancel()}
            >
              Cancel game
            </ConfirmButton>
            {others.length > 0 && <p className="menu__label">Remove a player</p>}
            {others.map((m) => (
              <ConfirmButton
                key={m.id}
                question={`Remove ${m.name} from the game? Their chips go into the pot.`}
                confirmLabel="Remove"
                onConfirm={() => void connection.kick(m.id)}
              >
                Remove {m.name}
              </ConfirmButton>
            ))}
          </>
        )}
      </div>
    </details>
  );
}
