import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import { type Card, type GameEvent, type GameView, seededRng } from '@scit-scat/engine';
import type {
  AckResult,
  ChatMessage,
  ClientToServerEvents,
  DepartureReason,
  ErrorCode,
  ServerToClientEvents,
  TableState,
} from '@scit-scat/protocol';
import { type BuildOptions, buildApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { TEST_DATABASE_URL } from './database.ts';

/**
 * Every test server shuffles the same way, so tests see the same hands on every run. With random
 * hands, a Scit Scat now and then ends a round before a test has made its move.
 */
const SEED = Number(process.env.TEST_SEED ?? 1);

export interface TestServer {
  url: string;
  close: () => Promise<void>;
}

/** Start the real server, with the test database and dev login, on a random local port. */
export async function startServer(
  env: Record<string, string> = {},
  options: BuildOptions = {},
): Promise<TestServer> {
  const app = await buildApp(
    loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DATABASE_URL,
      DEV_LOGIN: 'true',
      AUTO_DEAL_MS: '60000',
      // Every test client comes from 127.0.0.1, so per-IP limits are raised (tests that check
      // them set their own).
      RATE_LIMIT_LOGIN: '10000',
      RATE_LIMIT_SOCKETS: '10000',
      RATE_LIMIT_HTTP: '10000',
      ...env,
    }),
    { rng: seededRng(SEED), ...options },
  );
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, close: () => app.close() };
}

/** Dev-login over HTTP (as an admin unless told otherwise) and return the session cookie. */
export async function login(
  url: string,
  name: string,
  admin = true,
): Promise<{ cookie: string; id: string }> {
  const res = await fetch(`${url}/api/dev/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, admin }),
  });
  if (!res.ok) throw new Error(`login failed: ${res.status}`);
  const cookie = res.headers.getSetCookie()[0]?.split(';')[0];
  if (!cookie) throw new Error('no cookie');
  const user = (await res.json()) as { id: string };
  return { cookie, id: user.id };
}

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type EventName = keyof ClientToServerEvents;

/** A connected test client that records everything the server sends it. */
export class Client {
  readonly name: string;
  readonly id: string;
  readonly cookie: string;
  readonly socket: ClientSocket;
  state: TableState | null = null;
  readonly states: (TableState | null)[] = [];
  readonly events: GameEvent[] = [];
  readonly departures: DepartureReason[] = [];
  /** Chat received live, and the history sent on joining or connecting. */
  readonly chat: ChatMessage[] = [];
  history: ChatMessage[] | null = null;
  private waiters: (() => void)[] = [];

  private constructor(name: string, id: string, cookie: string, socket: ClientSocket) {
    this.name = name;
    this.id = id;
    this.cookie = cookie;
    this.socket = socket;
    socket.on('table:state', (state, departure) => {
      this.state = state;
      this.states.push(state);
      if (departure) this.departures.push(departure);
      this.notify();
    });
    socket.on('chat:message', (message) => {
      this.chat.push(message);
      this.notify();
    });
    socket.on('chat:history', ({ messages }) => {
      this.history = messages;
      this.notify();
    });
    socket.on('game:events', ({ events }) => {
      this.events.push(...events);
      this.notify();
    });
  }

  static async connect(server: TestServer, name: string, session?: { cookie: string; id: string }) {
    const { cookie, id } = session ?? (await login(server.url, name));
    const socket: ClientSocket = io(server.url, {
      transports: ['websocket'],
      extraHeaders: { cookie },
      forceNew: true,
      reconnection: false,
    });
    const client = new Client(name, id, cookie, socket);
    // The server sends the current table state (or null) as soon as we connect.
    await client.waitFor(() => client.states.length > 0);
    return client;
  }

  get game(): GameView | null {
    return this.state?.game ?? null;
  }

  request(event: EventName, payload: unknown): Promise<AckResult<{ version?: number }>> {
    return new Promise((resolve) => {
      (this.socket.emit as (e: string, p: unknown, ack: (r: unknown) => void) => void)(
        event,
        payload,
        (result) => resolve(result as AckResult<{ version?: number }>),
      );
    });
  }

  /** Make a request that must succeed. */
  async ok(event: EventName, payload: unknown = {}): Promise<{ version?: number }> {
    const result = await this.request(event, payload);
    if (!result.ok) {
      throw new Error(`${this.name} ${event} failed: ${result.error.code} ${result.error.message}`);
    }
    return result;
  }

  /** Make a request that must fail, and return its error code. */
  async fails(event: EventName, payload: unknown = {}): Promise<ErrorCode> {
    const result = await this.request(event, payload);
    if (result.ok) throw new Error(`${this.name} ${event} unexpectedly succeeded`);
    return result.error.code;
  }

  /** Send a game move at the version this client last saw. */
  move(move: { type: string; card?: Card }) {
    return this.ok('game:action', { version: this.game?.version ?? 0, move });
  }

  /** Resolve once `predicate` holds, re-checking after every message from the server. */
  waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
    if (predicate()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== check);
        reject(new Error(`${this.name}: timed out waiting for condition`));
      }, timeoutMs);
      const check = () => {
        if (!predicate()) return;
        clearTimeout(timer);
        this.waiters = this.waiters.filter((w) => w !== check);
        resolve();
      };
      this.waiters.push(check);
    });
  }

  /** Wait until this client has seen at least game version `version`. */
  synced(version: number): Promise<void> {
    return this.waitFor(() => (this.game?.version ?? -1) >= version);
  }

  close(): void {
    this.socket.disconnect();
  }

  private notify(): void {
    for (const waiter of [...this.waiters]) waiter();
  }
}

/** Connect several clients, have the first create a table, and the rest join it. */
export async function tableOf(server: TestServer, count: number, name = 'Test Table') {
  const clients = await Promise.all(
    Array.from({ length: count }, (_, i) => Client.connect(server, `Player ${i + 1}`)),
  );
  const [host, ...guests] = clients;
  if (!host) throw new Error('need at least one client');
  await host.ok('table:create', { name });
  for (const guest of guests) await guest.ok('table:join', { name });
  await Promise.all(clients.map((c) => c.waitFor(() => c.state?.members.length === count)));
  return { host, guests, clients };
}

/** Start the game and wait until everyone sees it. */
export async function startGame(host: Client, clients: Client[]): Promise<void> {
  await host.ok('table:start');
  await Promise.all(clients.map((c) => c.waitFor(() => c.game !== null)));
}
