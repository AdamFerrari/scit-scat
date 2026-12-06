// Load check: many tables of bots playing at once against a running server.
//
//   pnpm --filter @scit-scat/server load -- --url http://127.0.0.1:3000 --tables 20 --players 8
//
// The server needs DEV_LOGIN=true and per-IP limits raised (every bot comes from one address):
// RATE_LIMIT_LOGIN=1000 RATE_LIMIT_SOCKETS=1000. Never point this at production.
import { parseArgs } from 'node:util';
import { io, type Socket } from 'socket.io-client';
import type { Card } from '@scit-scat/engine';
import type {
  AckResult,
  ClientToServerEvents,
  ServerToClientEvents,
  TableState,
} from '@scit-scat/protocol';

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:3000' },
    tables: { type: 'string', default: '20' },
    players: { type: 'string', default: '8' },
    seconds: { type: 'string', default: '60' },
    /** How long a bot "thinks" before each move, in ms (randomized ±50%). */
    think: { type: 'string', default: '300' },
  },
});
const URL = values.url;
const TABLES = Number(values.tables);
const PLAYERS = Number(values.players);
const SECONDS = Number(values.seconds);
const THINK_MS = Number(values.think);

type BotSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const latencies: number[] = [];
const errors = new Map<string, number>();
let moves = 0;
let gamesFinished = 0;
let stopping = false;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function login(name: string): Promise<string> {
  const res = await fetch(`${URL}/api/dev/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, admin: true }),
  });
  if (!res.ok) throw new Error(`login ${name} failed: ${res.status}`);
  return res.headers.getSetCookie()[0]?.split(';')[0] ?? '';
}

class Bot {
  readonly name: string;
  socket!: BotSocket;
  state: TableState | null = null;
  private thinking = false;

  constructor(name: string) {
    this.name = name;
  }

  async connect(): Promise<void> {
    const cookie = await login(this.name);
    this.socket = io(URL, { transports: ['websocket'], extraHeaders: { cookie }, forceNew: true });
    await new Promise<void>((resolve, reject) => {
      this.socket.once('table:state', () => resolve());
      this.socket.once('connect_error', reject);
    });
    this.socket.on('table:state', (state) => {
      this.state = state;
      void this.maybeMove();
    });
  }

  /** Send a request; record how long the server took to answer. */
  async request(event: keyof ClientToServerEvents, payload: object): Promise<AckResult> {
    const started = performance.now();
    const emit = this.socket.emit as (e: string, p: object, ack: (r: AckResult) => void) => void;
    const result = await new Promise<AckResult>((resolve) =>
      emit.call(this.socket, event, payload, resolve),
    );
    latencies.push(performance.now() - started);
    if (!result.ok) errors.set(result.error.code, (errors.get(result.error.code) ?? 0) + 1);
    return result;
  }

  private async maybeMove(): Promise<void> {
    const game = this.state?.game;
    const legal = game?.you?.legalActions ?? [];
    if (stopping || this.thinking || !game || legal.length === 0) return;
    this.thinking = true;
    await sleep(THINK_MS * (0.5 + Math.random()));
    this.thinking = false;
    const now = this.state?.game;
    if (stopping || !now || now.version !== game.version) return; // someone else moved
    let move: { type: string; card?: Card };
    if (legal.includes('deal')) move = { type: 'deal' };
    else if (legal.includes('discard')) {
      const hand = now.you?.hand ?? [];
      move = { type: 'discard', card: hand[Math.floor(Math.random() * hand.length)] };
    } else if (legal.includes('knock') && Math.random() < 0.1) move = { type: 'knock' };
    else move = { type: Math.random() < 0.5 ? 'drawStock' : 'drawDiscard' };
    moves += 1;
    await this.request('game:action', { version: now.version, move });
  }
}

async function runTable(index: number): Promise<Bot[]> {
  const bots = Array.from({ length: PLAYERS }, (_, i) => new Bot(`Load ${index}-${i}`));
  await Promise.all(bots.map((b) => b.connect()));
  const [host, ...guests] = bots;
  if (!host) throw new Error('need at least one player per table');
  const name = `Load ${index} ${Date.now() % 100000}`;
  await host.request('table:create', { name });
  for (const guest of guests) await guest.request('table:join', { name });
  await host.request('table:start', {});
  host.socket.on('table:state', (state) => {
    if (state?.status === 'finished') gamesFinished += 1;
  });
  return bots;
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
}

console.log(`${TABLES} tables × ${PLAYERS} players against ${URL} for ${SECONDS}s…`);
const setupStart = performance.now();
const tables = await Promise.all(Array.from({ length: TABLES }, (_, i) => runTable(i)));
console.log(`Set up in ${((performance.now() - setupStart) / 1000).toFixed(1)}s. Playing…`);
latencies.length = 0;

const started = performance.now();
await sleep(SECONDS * 1000);
stopping = true;
const elapsed = (performance.now() - started) / 1000;

const sorted = [...latencies].sort((a, b) => a - b);
const ms = (n: number) => `${n.toFixed(1)}ms`;
console.log(`
Moves:          ${moves} (${(moves / elapsed).toFixed(1)}/s across all tables)
Games finished: ${gamesFinished}
Answer time:    p50 ${ms(percentile(sorted, 50))}  p95 ${ms(percentile(sorted, 95))}  p99 ${ms(percentile(sorted, 99))}  max ${ms(sorted.at(-1) ?? 0)}
Errors:         ${errors.size === 0 ? 'none' : [...errors].map(([code, n]) => `${code} ×${n}`).join(', ')}`);

// Tidy up: cancel the games and disconnect.
await Promise.all(tables.map((bots) => bots[0]?.request('table:cancel', {})));
for (const bots of tables) for (const bot of bots) bot.socket.disconnect();
