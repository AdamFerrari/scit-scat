import { io, type Socket } from 'socket.io-client';
import type { Card } from '@scit-scat/engine';
import type {
  AckResult,
  ChatMessage,
  ClientToServerEvents,
  DepartureReason,
  GameMove,
  ServerToClientEvents,
  TableState,
} from '@scit-scat/protocol';
import {
  type Announcement,
  announcementFrom,
  chatEntries,
  type FeedEntry,
  feedEntries,
  MAX_FEED,
  rememberNames,
} from './feed.ts';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'loggedOut';

export interface Snapshot {
  status: ConnectionStatus;
  /** Undefined until the server has told us; null when we're not at a table. */
  table: TableState | null | undefined;
  /** Why we last left a table, if we didn't choose to. */
  departure: DepartureReason | null;
  feed: FeedEntry[];
  announcement: Announcement | null;
  /** Server clock minus our clock, in ms. */
  clockOffset: number;
  /** A request is in flight (used to stop double taps). */
  busy: boolean;
  error: string | null;
}

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type RequestName = keyof ClientToServerEvents;

/** Errors the user doesn't need to hear about. */
const SILENT_ERRORS = new Set(['STALE_STATE']);

export const REQUEST_TIMEOUT_MS = 10_000;
export const OFFLINE = "You're offline. Wait for the connection to come back, then try again.";
export const NO_ANSWER = "The server didn't answer. Check your connection and try again.";

/**
 * The browser's connection to the game server. Holds the latest state pushed by the server and
 * exposes it as immutable snapshots for React (`useSyncExternalStore`).
 */
export class GameConnection {
  private readonly socket: ClientSocket;
  private readonly listeners = new Set<() => void>();
  private readonly names = new Map<string, string>();
  private nextId = 1;
  /** Chat already in the feed, since history repeats messages we may have had live. */
  private readonly seenChat = new Set<number>();
  private snapshot: Snapshot = {
    status: 'connecting',
    table: undefined,
    departure: null,
    feed: [],
    announcement: null,
    clockOffset: 0,
    busy: false,
    error: null,
  };

  /** Call `open()` to connect. */
  constructor(url?: string) {
    const options = { withCredentials: true, autoConnect: false };
    this.socket = url ? io(url, options) : io(options);

    this.socket.on('connect', () => this.update({ status: 'connected' }));
    this.socket.on('disconnect', (reason) => {
      this.update({ status: 'reconnecting' });
      // The server closed us: our session ended (signed out elsewhere) or the server is
      // restarting. Socket.IO won't retry by itself here; try once, and the handshake tells us
      // which (NOT_LOGGED_IN below), with normal retries if the server is still down.
      if (reason === 'io server disconnect') this.socket.connect();
    });
    this.socket.on('connect_error', (err) => {
      if (err.message === 'NOT_LOGGED_IN') {
        this.socket.disconnect();
        this.update({ status: 'loggedOut' });
      } else {
        this.update({ status: 'reconnecting' });
      }
    });

    this.socket.on('table:state', (table, departure) => {
      rememberNames(this.names, table);
      const previous = this.snapshot.table;
      const sameTable = previous && table && previous.id === table.id;
      if (!sameTable) this.seenChat.clear();
      this.update({
        table,
        departure: departure ?? (table ? null : this.snapshot.departure),
        feed: sameTable ? this.snapshot.feed : [],
        announcement: sameTable ? this.snapshot.announcement : null,
        clockOffset: table ? table.serverNow - Date.now() : this.snapshot.clockOffset,
      });
    });

    this.socket.on('chat:message', (message) => this.addChat([message]));
    this.socket.on('chat:history', ({ tableId, messages }) => {
      if (tableId === this.snapshot.table?.id) this.addChat(messages);
    });

    this.socket.on('game:events', ({ events }) => {
      const nameOf = (id: string) => this.names.get(id) ?? 'Someone';
      const entries = feedEntries(events, nameOf, this.nextId);
      this.nextId += entries.length;
      const announcement = announcementFrom(events, nameOf, this.nextId++);
      this.update({
        feed: [...this.snapshot.feed, ...entries].slice(-MAX_FEED),
        announcement: announcement ?? this.snapshot.announcement,
      });
    });
  }

  // --- React integration ---------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): Snapshot => this.snapshot;

  open(): void {
    this.update({ status: 'connecting' });
    this.socket.connect();
  }

  close(): void {
    this.socket.disconnect();
  }

  // --- requests ------------------------------------------------------------------------------

  create = (name: string) => this.request('table:create', { name });
  join = (name: string) => this.request('table:join', { name });
  startSolo = (opponents: number) => this.request('solo:start', { opponents });
  leave = () => this.request('table:leave', {});
  resign = () => this.request('game:resign', {});
  start = () => this.request('table:start', {});
  cancel = () => this.request('table:cancel', {});
  kick = (playerId: string) => this.request('table:kick', { playerId });

  /** Chat doesn't hold up the game's buttons, and the chat box shows its own errors. */
  sendChat = (text: string) => this.request('chat:send', { text }, { background: true });

  move = (move: GameMove) =>
    this.request('game:action', { version: this.snapshot.table?.game?.version ?? 0, move });
  deal = () => this.move({ type: 'deal' });
  drawDiscard = () => this.move({ type: 'drawDiscard' });
  drawStock = () => this.move({ type: 'drawStock' });
  knock = () => this.move({ type: 'knock' });
  discard = (card: Card) => this.move({ type: 'discard', card });

  dismissAnnouncement = () => this.update({ announcement: null });
  clearError = () => this.update({ error: null });
  clearDeparture = () => this.update({ departure: null });

  /**
   * Send a request and wait for the server's answer. Resolves to an error message, or null on
   * success; failures are also shown as the current error. A `background` request does neither
   * that nor marks the connection busy.
   */
  private request(
    event: RequestName,
    payload: object,
    { background = false } = {},
  ): Promise<string | null> {
    const update = (patch: Partial<Snapshot>) => {
      if (!background) this.update(patch);
    };
    const failed = (message: string) => {
      update({ busy: false, error: message });
      return message;
    };
    // Don't queue requests while offline: by the time we're back, the game will have moved on.
    if (!this.socket.connected) return Promise.resolve(failed(OFFLINE));
    update({ busy: true, error: null });
    return new Promise((resolve) => {
      const socket = this.socket.timeout(REQUEST_TIMEOUT_MS);
      const emit = socket.emit as (
        e: string,
        p: object,
        ack: (err: Error | null, r: AckResult) => void,
      ) => void;
      emit.call(socket, event, payload, (err, result) => {
        if (err) resolve(failed(NO_ANSWER));
        else if (result.ok) {
          update({ busy: false });
          resolve(null);
        } else if (SILENT_ERRORS.has(result.error.code)) {
          update({ busy: false });
          resolve(result.error.message);
        } else resolve(failed(result.error.message));
      });
    });
  }

  private addChat(messages: ChatMessage[]): void {
    const fresh = messages.filter((m) => !this.seenChat.has(m.id));
    if (fresh.length === 0) return;
    for (const m of fresh) this.seenChat.add(m.id);
    const entries = chatEntries(fresh, this.nextId);
    this.nextId += entries.length;
    this.update({ feed: [...this.snapshot.feed, ...entries].slice(-MAX_FEED) });
  }

  private update(patch: Partial<Snapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
}
