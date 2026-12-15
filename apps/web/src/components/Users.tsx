import { useCallback, useEffect, useState } from 'react';
import { listUsers, type Role, setRole, type UserListing } from '../api.ts';
import { TopBar } from './TopBar.tsx';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** The owner's page: everyone who has signed in, and who is an admin. */
export function Users({ onBack }: { onBack: () => void }) {
  const [users, setUsers] = useState<UserListing[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    listUsers()
      .then(setUsers)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);
  useEffect(load, [load]);

  async function change(user: UserListing, role: Role) {
    setBusyId(user.id);
    setError(null);
    try {
      await setRole(user.id, role);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <main className="screen">
      <TopBar />
      <header className="game__bar">
        <h1>Users</h1>
        <button type="button" className="button button--small button--secondary" onClick={onBack}>
          Back
        </button>
      </header>
      <p className="muted">Admins can host tables. Everyone else can join a table by name.</p>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      {!users && !error && <p>Loading…</p>}
      {users && (
        <ul className="users" aria-label="Users">
          {users.map((u) => (
            <li key={u.id} className="users__item">
              <div className="users__who">
                <strong>{u.name}</strong>
                {u.isOwner ? (
                  <span className="tag">owner</span>
                ) : (
                  u.role === 'admin' && <span className="tag">admin</span>
                )}
                <span className="users__email">{u.email}</span>
                <span className="users__seen muted">
                  Last signed in {dateFormat.format(new Date(u.lastLoginAt))}
                </span>
                <span className="users__seen muted">
                  {u.lastGameAt
                    ? `Last finished a game ${timeFormat.format(new Date(u.lastGameAt))}`
                    : 'No finished games yet'}
                </span>
                {u.playing && (
                  <span className="users__playing">
                    {u.playing.singlePlayer
                      ? 'Playing single player'
                      : `Playing at Table ${u.playing.tableName}`}
                  </span>
                )}
              </div>
              {!u.isOwner &&
                (u.role === 'admin' ? (
                  <button
                    type="button"
                    className="button button--small button--secondary"
                    disabled={busyId === u.id}
                    onClick={() => void change(u, 'player')}
                  >
                    Remove admin
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button button--small button--primary"
                    disabled={busyId === u.id}
                    onClick={() => void change(u, 'admin')}
                  >
                    Make admin
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
