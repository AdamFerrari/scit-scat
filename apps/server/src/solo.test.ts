import { Writable } from 'node:stream';
import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cardValue, chooseMove, type GameEvent, seededRng } from '@scit-scat/engine';
import { connectDatabase } from './db/client.ts';
import { createBots } from './tables/bots.ts';
import { PostgresTableStore } from './tables/store.ts';
import { resetDatabase, TEST_DATABASE_URL } from './test/database.ts';
import { Client, login, startGame, startServer, tableOf, type TestServer } from './test/harness.ts';

// Single player: one person against bots, which move on the server's timers (2ms in most tests).

let server: TestServer;
const clients: Client[] = [];
// Tests move faster than people do.
const FAST = { RATE_LIMIT_MOVES: '0', RATE_LIMIT_TABLE: '0' };
/** Long enough that a bot never gets round to moving during a test. */
const SLOW_BOTS = { ...FAST, BOT_TURN_MS: '600000', BOT_DEAL_MS: '600000' };

beforeEach(async () => {
  await resetDatabase();
  server = await startServer(FAST);
});
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await server.close();
});

async function restart(env: Record<string, string> = FAST): Promise<void> {
  for (const c of clients) c.close();
  await server.close();
  server = await startServer(env);
}

async function connect(name: string, session?: Client): Promise<Client> {
  const client = await Client.connect(server, name, session);
  clients.push(client);
  return client;
}

async function solo(opponents: number, name = 'Ann'): Promise<Client> {
  const client = await connect(name);
  await client.ok('solo:start', { opponents });
  await client.waitFor(() => client.game !== null);
  return client;
}

async function query<T extends object>(text: string): Promise<T[]> {
  const sql = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    return (await sql.unsafe(text)) as unknown as T[];
  } finally {
    await sql.end();
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const yourMove = (c: Client) => (c.game?.you?.legalActions.length ?? 0) > 0;
const over = (c: Client) => c.state !== null && c.state.status !== 'playing';

/** Play until the game ends or `stop` says so: sensibly, or as badly as possible. */
async function playOn(
  client: Client,
  style: 'well' | 'badly',
  stop: () => boolean = () => false,
): Promise<void> {
  const rng = seededRng(99);
  for (;;) {
    await client.waitFor(() => over(client) || stop() || yourMove(client), 5000);
    const game = client.game;
    if (over(client) || stop() || !game?.you) return;
    const { legalActions, hand } = game.you;
    let move = chooseMove(game, client.events, { boldness: 0.5, memory: 3, carelessness: 0 }, rng);
    if (style === 'badly' && !legalActions.includes('deal')) {
      const highest = [...hand].sort((a, b) => cardValue(b) - cardValue(a))[0]!;
      move = legalActions.includes('discard')
        ? { type: 'discard', playerId: client.id, card: highest }
        : { type: 'drawStock', playerId: client.id };
    }
    const { type, ...rest } = move as { type: string };
    const card = 'card' in rest ? { card: rest.card as never } : {};
    const { version } = await client.move({ type, ...card });
    await client.waitFor(() => over(client) || (client.game?.version ?? -1) >= version!);
  }
}

describe('starting', () => {
  it('seats you and your opponents and goes straight into play, admin or not', async () => {
    await restart(SLOW_BOTS);
    const ann = await Client.connect(server, 'Ann', await login(server.url, 'Ann', false));
    clients.push(ann);
    await ann.ok('solo:start', { opponents: 3 });
    await ann.waitFor(() => ann.game !== null);
    expect(ann.state).toMatchObject({
      name: 'Ann // single player',
      status: 'playing',
      singlePlayer: true,
    });
    expect(ann.game?.players).toHaveLength(4);
    const bots = ann.state!.members.filter((m) => m.bot);
    expect(bots).toHaveLength(3);
    expect(bots.every((b) => b.connected)).toBe(true);
    expect(new Set(ann.state!.members.map((m) => m.name)).size).toBe(4);
  });

  it('needs 1 to 4 opponents', async () => {
    const ann = await connect('Ann');
    for (const opponents of [0, 5, 1.5, '2', undefined]) {
      expect(await ann.fails('solo:start', { opponents })).toBe('INVALID_REQUEST');
    }
    expect(ann.state).toBeNull();
  });

  it('is refused while you are at another table, and keeps you from joining one', async () => {
    await restart(SLOW_BOTS);
    const { host } = await tableOf(server, 1, 'Friends');
    clients.push(host);
    expect(await host.fails('solo:start', { opponents: 1 })).toBe('ALREADY_AT_TABLE');
    const ann = await solo(1);
    expect(await ann.fails('solo:start', { opponents: 1 })).toBe('ALREADY_AT_TABLE');
    expect(await ann.fails('table:join', { name: 'Friends' })).toBe('ALREADY_AT_TABLE');
  });

  it('works for two people with the same name, and their games are saved and restored', async () => {
    await restart(SLOW_BOTS);
    const first = await solo(1);
    const second = await solo(2, 'Bea');
    // Names needn't be unique with Google sign-in, though they are with the test sign-in.
    await query(`update tables set name = 'Ann // single player'`);
    const rows = await query<{ bots: { memory: number }[] }>(
      `select bots from tables where status='playing'`,
    );
    expect(rows.map((r) => r.bots.length).sort()).toEqual([1, 2]);
    for (const bot of rows.flatMap((r) => r.bots)) expect([1, 2, 3]).toContain(bot.memory);
    // Games saved before bots had a memory limit or made mistakes still come back.
    await query(`update tables set bots = (select jsonb_agg(b - 'memory' - 'carelessness') from jsonb_array_elements(bots) b)
                 where bots is not null`);
    await restart(SLOW_BOTS);
    expect((await connect('Ann', first)).game?.players).toHaveLength(2);
    expect((await connect('Bea', second)).game?.players).toHaveLength(3);
  });

  it('leaves the rule about unique table names alone for other tables', async () => {
    const { host } = await tableOf(server, 1, 'Friends');
    clients.push(host);
    await expect(
      query(`insert into tables (id, name, created_by, status)
             select gen_random_uuid(), 'FRIENDS', created_by, 'lobby' from tables`),
    ).rejects.toThrow(/unique/);
  });
});

describe('moving on to another game', () => {
  it('always leaves you at the new table, however the saves are timed', async () => {
    await restart(SLOW_BOTS);
    const ann = await connect('Ann');
    for (let i = 0; i < 40; i++) {
      await ann.ok('solo:start', { opponents: 1 });
      await pause(3);
      expect(ann.state?.singlePlayer).toBe(true);
      await ann.ok('table:cancel');
      await ann.ok('table:create', { name: `Table ${i}` });
      await pause(3);
      expect(ann.state?.name).toBe(`Table ${i}`);
      await ann.ok('table:cancel');
    }
  });
});

describe('playing', { timeout: 30_000 }, () => {
  it.each([1, 4])('a whole game against %i', async (opponents) => {
    const ann = await solo(opponents);
    await playOn(ann, 'well');
    expect(ann.state?.status).toBe('finished');
    const bots = ann.state!.members.filter((m) => m.bot).map((m) => m.id);
    const moved = new Set(ann.events.flatMap((e) => (e.type === 'discarded' ? [e.playerId] : [])));
    for (const id of bots) expect(moved).toContain(id);
  });

  it('a bot can win, which is saved without a winning user', async () => {
    const ann = await solo(1);
    await playOn(ann, 'badly');
    expect(ann.state?.status).toBe('finished');
    expect(ann.game?.winnerId).toBe('bot-1');
    const [game] = await query<{ winner_user_id: string | null; winner: string }>(
      `select winner_user_id, state->>'winnerId' as winner from games`,
    );
    expect(game).toEqual({ winner_user_id: null, winner: 'bot-1' });
  });

  it('you can win, which is saved', async () => {
    const ann = await solo(1);
    // Play until one is won, which is nearly always in the first few.
    for (let i = 0; i < 10; i++) {
      await playOn(ann, 'well');
      if (ann.game?.winnerId === ann.id) break;
      await ann.ok('solo:start', { opponents: 1 });
      await ann.waitFor(() => ann.state?.status === 'playing');
    }
    expect(ann.game?.winnerId).toBe(ann.id);
    expect(await query(`select * from games where winner_user_id = '${ann.id}'`)).toHaveLength(1);
  });

  it('ends at once when you are knocked out with several bots left', async () => {
    const ann = await solo(4);
    await playOn(ann, 'badly');
    expect(ann.game?.you?.status).toBe('eliminated');
    expect(ann.game?.players.filter((p) => p.status === 'active').length).toBeGreaterThan(1);
    expect(ann.state?.status).toBe('finished');
    expect(ann.game).toMatchObject({ phase: 'gameOver', winnerId: null, cancelled: false });
    expect(ann.game?.lastRound?.eliminatedIds).toContain(ann.id);
    expect(ann.events.map((e) => e.type)).not.toContain('gameCancelled');

    const version = ann.game?.version;
    await pause(100);
    expect(ann.game?.version).toBe(version);
    const [table] = await query<{ status: string; ended_at: Date }>('select * from tables');
    expect(table).toMatchObject({ status: 'finished' });
    expect(table?.ended_at).toBeInstanceOf(Date);

    // And straight into another.
    await ann.ok('solo:start', { opponents: 4 });
    await ann.waitFor(() => ann.state?.status === 'playing');
  });

  it('lets you deal for a bot rather than wait', async () => {
    await restart(SLOW_BOTS);
    let ann = await solo(1);
    while (ann.game?.dealerId === ann.id) {
      await ann.ok('table:cancel');
      ann = await solo(1);
    }
    expect(ann.game?.you?.legalActions).not.toContain('deal');
    const { version } = await ann.move({ type: 'deal' });
    await ann.synced(version!);
    expect(ann.game?.phase).not.toBe('awaitingDeal');
    expect(ann.events).toContainEqual(
      expect.objectContaining({ type: 'dealt', dealerId: 'bot-1' }),
    );
  });

  it('a bot deals after its own delay, which is shorter before the first round', async () => {
    await restart({ ...FAST, BOT_DEAL_MS: '50000', AUTO_DEAL_MS: '90000', BOT_TURN_MS: '20' });
    const ann = await solo(1);
    const wait = () => ann.state!.autoDealAt! - ann.state!.serverNow;
    const dealer = () => ann.game?.dealerId;
    for (const state of ann.states) {
      if (state?.game?.phase !== 'awaitingDeal' || state.game.dealerId === ann.id) continue;
      expect(state.autoDealAt! - state.serverNow).toBeLessThanOrEqual(20);
    }
    await playOn(
      ann,
      'well',
      () => ann.game?.phase === 'awaitingDeal' && dealer() === 'bot-1' && ann.game.roundNumber > 0,
    );
    expect(dealer()).toBe('bot-1');
    expect(wait()).toBeGreaterThan(45_000);
    expect(wait()).toBeLessThanOrEqual(50_000);
  });
});

describe('being away', { timeout: 30_000 }, () => {
  const version = async () =>
    (await query<{ version: number }>('select version from games'))[0]!.version;

  /** Leave just as the game is waiting for a bot, and check nothing happens until we're back. */
  async function leaveAndReturn(ann: Client): Promise<void> {
    const left = ann.game!.version;
    ann.close();
    await pause(600);
    expect(await version()).toBe(left);
    const back = await connect('Ann', ann);
    await back.waitFor(() => back.game!.version > left);
  }

  it("pauses during a bot's turn", async () => {
    await restart({ ...FAST, BOT_TURN_MS: '200', BOT_DEAL_MS: '200' });
    const ann = await solo(2);
    const botsTurn = () =>
      ann.game?.phase === 'awaitingDraw' && ann.game.currentPlayerId !== ann.id;
    await playOn(ann, 'well', botsTurn);
    await leaveAndReturn(ann);
  });

  it('pauses before a bot deals', async () => {
    await restart({ ...FAST, BOT_TURN_MS: '2', BOT_DEAL_MS: '200' });
    const ann = await solo(2);
    await playOn(ann, 'well', () => {
      const game = ann.game;
      return game?.phase === 'awaitingDeal' && game.roundNumber > 0 && game.dealerId !== ann.id;
    });
    await leaveAndReturn(ann);
  });
});

describe('restarting the server', () => {
  it("picks up in the middle of a bot's turn, with the same opponents", async () => {
    const ann = await solo(3);
    // Get a little way into a round, then stop the bots while one is about to move.
    await playOn(ann, 'well', () => ann.events.filter((e) => e.type === 'discarded').length > 4);
    await restart(SLOW_BOTS);
    const bots = await query<{ bots: unknown }>('select bots from tables');
    const paused = await connect('Ann', ann);
    const version = paused.game!.version;
    expect(paused.state?.members.map((m) => m.name)).toEqual(ann.state?.members.map((m) => m.name));

    await restart();
    const back = await connect('Ann', ann);
    await back.waitFor(() => back.game!.version > version || yourMove(back));
    await playOn(back, 'well', () => back.events.filter((e) => e.type === 'discarded').length > 8);
    expect(await query('select bots from tables')).toEqual(bots);
  });

  it('reloads what has happened this round, and nothing from before it', async () => {
    const ann = await solo(2);
    await playOn(
      ann,
      'well',
      () =>
        ann.game!.roundNumber > 1 &&
        ann.events.slice(ann.events.findLastIndex((e) => e.type === 'dealt')).length > 4,
    );
    for (const c of clients) c.close();
    await server.close();
    const database = connectDatabase(TEST_DATABASE_URL);
    const [table] = await new PostgresTableStore(database.db).loadActive();
    await database.close();
    server = await startServer(FAST);

    const all = await query<{ payload: GameEvent }>('select payload from game_events order by seq');
    const lastDeal = all.findLastIndex((e) => e.payload.type === 'dealt');
    expect(lastDeal).toBeGreaterThan(1);
    expect(table?.roundEvents).toEqual(all.slice(lastDeal).map((e) => e.payload));
  });
});

describe('leaving', () => {
  it('ends the game, even while a bot is thinking', async () => {
    const ann = await solo(4);
    await ann.ok('table:leave');
    await ann.waitFor(() => ann.state === null);
    await pause(50);
    expect(ann.state).toBeNull();
    expect(await query('select status from tables')).toEqual([{ status: 'cancelled' }]);
    await restart();
    expect((await connect('Ann', ann)).state).toBeNull();
  });

  it('resigning ends it too, since there is nobody to watch with', async () => {
    await restart(SLOW_BOTS);
    const ann = await solo(3);
    await ann.ok('game:resign');
    await ann.waitFor(() => over(ann));
    expect(ann.state?.status).toBe('finished');
    expect(ann.game?.you?.status).toBe('resigned');
  });

  it('a game left alone for a week is cancelled, and more recent ones are kept', async () => {
    await restart(SLOW_BOTS);
    const old = await solo(1, 'Old');
    const recent = await solo(1, 'Recent');
    const { host, clients: friends } = await tableOf(server, 2, 'Friends');
    clients.push(...friends);
    await startGame(host, friends);
    await query(`update games set updated_at = now() - interval '8 days'
                 where table_id in (select id from tables where name not like 'Recent%')`);
    await query(`update games set updated_at = now() - interval '6 days'
                 where table_id in (select id from tables where name like 'Recent%')`);
    await restart(SLOW_BOTS); // checks at startup, and hourly

    const playing = () => query(`select name from tables where status = 'playing' order by name`);
    await expect.poll(playing).toEqual([{ name: 'Friends' }, { name: 'Recent // single player' }]);
    expect((await connect('Old', old)).state).toBeNull();
    expect((await connect('Recent', recent)).state?.status).toBe('playing');
  });
});

describe('secrets', { timeout: 30_000 }, () => {
  it("never sends bots' cards or personalities to the browser, or writes them to the logs", async () => {
    let logs = '';
    const logStream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        logs += chunk.toString();
        done();
      },
    });
    for (const c of clients) c.close();
    await server.close();
    server = await startServer({ ...FAST, LOG_LEVEL: 'trace' }, { logStream });
    const ann = await connect('Ann');
    const received: string[] = [];
    ann.socket.onAny((...args: unknown[]) => received.push(JSON.stringify(args)));
    await ann.ok('solo:start', { opponents: 2 });
    await playOn(ann, 'well');

    expect(received.length).toBeGreaterThan(20);
    expect(received.join()).not.toContain('boldness');
    for (const state of ann.states) {
      if (state?.game?.phase === 'awaitingDraw') {
        expect(state.game.players.every((p) => !('hand' in p))).toBe(true);
      }
    }
    expect(logs).toContain('"singlePlayer":true');
    expect(logs).not.toMatch(/boldness|\brank\b|\bsuit\b/);
    expect(logs).not.toContain('"level":50');
  });
});

describe('createBots', () => {
  it("never gives a bot the player's name or another bot's", () => {
    const rng = seededRng(3);
    for (let i = 0; i < 200; i++) {
      const names = createBots(4, 'carmela', rng).map((b) => b.name);
      expect(names).not.toContain('Carmela');
      expect(new Set(names).size).toBe(4);
    }
  });
});
