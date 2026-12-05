import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Me } from '../api.ts';
import type { GameConnection, Snapshot } from './connection.ts';

export const ConnectionContext = createContext<GameConnection | null>(null);
export const MeContext = createContext<Me | null>(null);

/** The signed-in user. */
export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error('useMe must be used inside MeContext');
  return me;
}

export function useConnection(): GameConnection {
  const connection = useContext(ConnectionContext);
  if (!connection) throw new Error('useConnection must be used inside ConnectionContext');
  return connection;
}

/** The latest server state; re-renders whenever it changes. */
export function useSnapshot(): Snapshot {
  const connection = useConnection();
  return useSyncExternalStore(connection.subscribe, connection.getSnapshot);
}
