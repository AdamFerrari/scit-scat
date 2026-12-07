import { type FormEvent, useState } from 'react';
import { useConnection, useMe, useSnapshot } from '../store/context.tsx';
import { Title } from './Login.tsx';
import { SoloPanel } from './SoloPanel.tsx';
import { HelpLink } from './TopBar.tsx';

/** Not at a table yet: join one by name, play against bots, or (admins) create a table. */
export function Home({
  onLogout,
  onManageUsers,
}: {
  onLogout: () => void;
  onManageUsers: () => void;
}) {
  const connection = useConnection();
  const { departure, busy } = useSnapshot();
  const me = useMe();
  const [joinName, setJoinName] = useState('');
  const [createName, setCreateName] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);

  async function join(event: FormEvent) {
    event.preventDefault();
    connection.clearDeparture();
    setJoinError(await connection.join(joinName));
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    connection.clearDeparture();
    setCreateError(await connection.create(createName));
  }

  return (
    <main className="screen">
      <Title />
      <p className="greeting">
        Hi, <strong>{me.name}</strong>.{' '}
        {me.isOwner && (
          <>
            <button type="button" className="link" onClick={onManageUsers}>
              Manage users
            </button>{' '}
            ·{' '}
          </>
        )}
        <HelpLink /> ·{' '}
        <button type="button" className="link" onClick={onLogout}>
          Sign out
        </button>
      </p>

      {departure === 'kicked' && (
        <p className="notice" role="status">
          You were removed from the table.
        </p>
      )}

      <form className="panel form" onSubmit={join}>
        <h2>Join a table</h2>
        <label className="field">
          <span className="field__label">Table name</span>
          <input
            className="field__input"
            value={joinName}
            onChange={(e) => setJoinName(e.target.value)}
            maxLength={32}
            autoCapitalize="words"
            placeholder="The name your host gave you"
          />
        </label>
        {joinError && (
          <p className="form__error" role="alert">
            {joinError}
          </p>
        )}
        <button className="button button--primary" disabled={busy || !joinName.trim()}>
          Join
        </button>
        {!me.isAdmin && <p className="form__note">Ask an admin for the name of a table to join.</p>}
      </form>

      <SoloPanel />

      {me.isAdmin && (
        <form className="panel form" onSubmit={create}>
          <h2>Host a new table</h2>
          <label className="field">
            <span className="field__label">New table name</span>
            <input
              className="field__input"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              maxLength={32}
              autoCapitalize="words"
              placeholder="e.g. Friday Night"
            />
          </label>
          {createError && (
            <p className="form__error" role="alert">
              {createError}
            </p>
          )}
          <button className="button button--secondary" disabled={busy || !createName.trim()}>
            Create table
          </button>
        </form>
      )}
    </main>
  );
}
