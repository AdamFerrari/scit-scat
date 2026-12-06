import type { TableState } from '@scit-scat/protocol';
import { useConnection, useMe, useSnapshot } from '../store/context.tsx';
import { ActionFeed } from './ActionFeed.tsx';
import { ChatBox } from './ChatBox.tsx';
import { ConfirmButton } from './Confirm.tsx';
import { TopBar } from './TopBar.tsx';

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;

/** Waiting for the creator to start. */
export function Lobby({ table }: { table: TableState }) {
  const connection = useConnection();
  const { busy, feed } = useSnapshot();
  const me = useMe();
  const enough = table.members.length >= MIN_PLAYERS;

  return (
    <main className="screen">
      <TopBar />
      <header className="lobby__header">
        <p className="lobby__eyebrow">Table</p>
        <h1 className="lobby__name">{table.name}</h1>
        <p className="lobby__hint">
          {table.youAreCreator
            ? 'Tell your friends this table name so they can join.'
            : 'Waiting for the host to start the game.'}
        </p>
      </header>

      <section className="panel" aria-label="Players">
        <h2>
          Players{' '}
          <span className="muted">
            {table.members.length}/{MAX_PLAYERS}
          </span>
        </h2>
        <ul className="members">
          {table.members.map((m) => (
            <li key={m.id} className="members__item">
              <span
                className={`presence ${m.connected ? 'presence--on' : 'presence--off'}`}
                title={m.connected ? 'Connected' : 'Disconnected'}
                aria-label={m.connected ? 'connected' : 'disconnected'}
              />
              <span className="members__name">
                {m.name}
                {m.id === me.id && <span className="muted"> (you)</span>}
                {m.id === table.creatorId && <span className="tag">host</span>}
              </span>
              {table.youAreCreator && m.id !== me.id && (
                <ConfirmButton
                  className="button button--small button--secondary"
                  question={`Remove ${m.name} from the table?`}
                  confirmLabel="Remove"
                  onConfirm={() => void connection.kick(m.id)}
                >
                  Remove
                </ConfirmButton>
              )}
            </li>
          ))}
        </ul>
      </section>

      <div className="actions">
        {table.youAreCreator ? (
          <>
            <button
              type="button"
              className="button button--primary"
              disabled={busy || !enough}
              onClick={() => void connection.start()}
            >
              {enough ? 'Start game' : 'Need at least 2 players'}
            </button>
            <ConfirmButton
              question="Close this table? Everyone will be sent back."
              confirmLabel="Close table"
              onConfirm={() => void connection.cancel()}
            >
              Close table
            </ConfirmButton>
          </>
        ) : (
          <ConfirmButton
            question="Leave this table?"
            confirmLabel="Leave"
            onConfirm={() => void connection.leave()}
          >
            Leave table
          </ConfirmButton>
        )}
      </div>

      <ChatBox />
      <ActionFeed feed={feed} />
    </main>
  );
}
