import { useEffect, useState } from 'react';
import { fetchMe, logout, type Me } from './api.ts';
import { Game } from './components/Game.tsx';
import { Home } from './components/Home.tsx';
import { Lobby } from './components/Lobby.tsx';
import { Login } from './components/Login.tsx';
import { Users } from './components/Users.tsx';
import { GameConnection } from './store/connection.ts';
import { ConnectionContext, MeContext, useConnection, useSnapshot } from './store/context.tsx';

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchMe()
      .then(setMe)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  if (error) return <Splash text={`Can't reach the server: ${error}`} />;
  if (me === undefined) return <Splash text="Loading…" />;
  if (me === null) return <Login onLoggedIn={setMe} />;
  return (
    <Session
      me={me}
      onLogout={() => {
        void logout()
          .catch(() => undefined)
          .then(() => setMe(null));
      }}
    />
  );
}

/** Logged in: hold one socket connection for as long as the user is signed in. */
function Session({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const [connection] = useState(() => new GameConnection());
  useEffect(() => {
    connection.open();
    return () => connection.close();
  }, [connection]);
  return (
    <MeContext.Provider value={me}>
      <ConnectionContext.Provider value={connection}>
        <Screens onLogout={onLogout} />
      </ConnectionContext.Provider>
    </MeContext.Provider>
  );
}

function Screens({ onLogout }: { onLogout: () => void }) {
  const connection = useConnection();
  const { status, table, error } = useSnapshot();
  const [managingUsers, setManagingUsers] = useState(false);

  useEffect(() => {
    if (status === 'loggedOut') onLogout();
  }, [status, onLogout]);

  let screen;
  if (table === undefined) screen = <Splash text="Connecting…" />;
  else if (managingUsers) screen = <Users onBack={() => setManagingUsers(false)} />;
  else if (table === null) {
    screen = <Home onLogout={onLogout} onManageUsers={() => setManagingUsers(true)} />;
  } else if (table.status === 'lobby') screen = <Lobby table={table} />;
  else screen = <Game table={table} />;

  return (
    <>
      {status === 'reconnecting' && (
        <p className="banner banner--warning" role="status">
          Connection lost. Reconnecting…
        </p>
      )}
      {error && (
        <p className="banner banner--error" role="alert">
          {error}{' '}
          <button type="button" className="link" onClick={connection.clearError}>
            Dismiss
          </button>
        </p>
      )}
      {screen}
    </>
  );
}

function Splash({ text }: { text: string }) {
  return (
    <main className="screen screen--centered">
      <p>{text}</p>
    </main>
  );
}
