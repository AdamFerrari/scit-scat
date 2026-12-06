import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { clearDatabase } from './db/reset.ts';
import { resetDatabase, TEST_DATABASE_URL } from './test/database.ts';
import { Client, startGame, startServer, tableOf, type TestServer } from './test/harness.ts';

// The server saves every change to Postgres, and restores tables that were in the lobby or
// playing when it restarts.

let server: TestServer | null = null;
const clients: Client[] = [];

beforeEach(() => resetDatabase());
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await server?.close();
  server = null;
});

async function query<T extends object>(text: string): Promise<T[]> {
  const sql = postgres(TEST_DATABASE_URL, { max: 1 });
  try {
    return (await sql.unsafe(text)) as unknown as T[];
  } finally {
    await sql.end();
  }
}

/** Stop the server and start a new one on the same database, reconnecting everyone. */
async function restart(players: Client[]): Promise<Client[]> {
  for (const c of players) c.close();
  await server?.close();
  server = await startServer();
  const again = await Promise.all(
    players.map((c) => Client.connect(server!, c.name, { cookie: c.cookie, id: c.id })),
  );
  clients.push(...again);
  return again;
}

describe('saving', () => {
  it('records tables, members, the game and its events as play goes on', async () => {
    server = await startServer();
    const { host, clients: players } = await tableOf(server, 3, 'Saved Table');
    clients.push(...players);
    await startGame(host, players);
    const dealer = players.find((p) => p.game?.you?.legalActions.includes('deal'))!;
    await dealer.move({ type: 'deal' });

    const [table] = await query<{ name: string; status: string; started_at: Date | null }>(
      'select name, status, started_at from tables',
    );
    expect(table).toMatchObject({ name: 'Saved Table', status: 'playing' });
    expect(table?.started_at).toBeInstanceOf(Date);
    expect(await query('select * from table_players where left_at is null')).toHaveLength(3);
    const [game] = await query<{ version: number }>('select version from games');
    expect(game?.version).toBe(1);
    const events = await query<{ seq: number; type: string }>(
      'select seq, type from game_events order by seq',
    );
    expect(events.map((e) => [e.seq, e.type])).toEqual([
      [0, 'gameStarted'],
      [1, 'dealt'],
    ]);
  });

  it('a move is saved before it is acknowledged', async () => {
    server = await startServer();
    const { host, clients: players } = await tableOf(server, 2);
    clients.push(...players);
    await startGame(host, players);
    const dealer = players.find((p) => p.game?.you?.legalActions.includes('deal'))!;
    const { version } = await dealer.move({ type: 'deal' });
    const [game] = await query<{ version: number }>('select version from games');
    expect(game?.version).toBe(version);
  });

  it('marks members who leave', async () => {
    server = await startServer();
    const { guests, clients: players } = await tableOf(server, 3);
    clients.push(...players);
    await guests[0]!.ok('table:leave');
    expect(await query('select * from table_players where left_at is not null')).toHaveLength(1);
  });
});

describe('restarting the server', () => {
  it('resumes a game in progress exactly where it was, hands included', async () => {
    server = await startServer();
    const { host, clients: players } = await tableOf(server, 3);
    clients.push(...players);
    await startGame(host, players);
    const dealer = players.find((p) => p.game?.you?.legalActions.includes('deal'))!;
    const { version } = await dealer.move({ type: 'deal' });
    await Promise.all(players.map((p) => p.synced(version!)));
    const before = players.map((p) => p.game);

    const again = await restart(players);
    for (const [i, client] of again.entries()) {
      expect(client.state?.status).toBe('playing');
      expect(client.game?.version).toBe(version);
      expect(client.game?.you?.hand).toEqual(before[i]?.you?.hand);
      expect(client.game?.currentPlayerId).toBe(before[i]?.currentPlayerId);
    }

    // And play carries on.
    const current = again.find((c) => c.id === c.game?.currentPlayerId)!;
    const { version: next } = await current.move({ type: 'drawStock' });
    expect(next).toBe(version! + 1);
  });

  it('restores lobbies, keeps their names reserved, and lets people keep joining', async () => {
    server = await startServer();
    const { clients: players } = await tableOf(server, 2, 'Lobby Table');
    clients.push(...players);
    const again = await restart(players);
    expect(again[0]?.state).toMatchObject({ name: 'Lobby Table', status: 'lobby' });
    expect(again[0]?.state?.members.map((m) => m.name)).toEqual(['Player 1', 'Player 2']);

    const other = await Client.connect(server!, 'Other');
    clients.push(other);
    expect(await other.fails('table:create', { name: 'lobby table' })).toBe('TABLE_NAME_TAKEN');
    await other.ok('table:join', { name: 'Lobby Table' });
  });

  it('gives a dealer who was waiting a fresh auto-deal deadline', async () => {
    server = await startServer();
    const { host, clients: players } = await tableOf(server, 2);
    clients.push(...players);
    await startGame(host, players);
    const before = Date.now();
    const again = await restart(players);
    expect(again[0]?.state?.autoDealAt).toBeGreaterThan(before);
  });

  it('does not bring back finished or cancelled games', async () => {
    server = await startServer();
    const { host, clients: players } = await tableOf(server, 2);
    clients.push(...players);
    await startGame(host, players);
    await host.ok('table:cancel');
    const again = await restart(players);
    expect(again.every((c) => c.state === null)).toBe(true);
  });
});

describe('clearing the database (db:reset-dev)', () => {
  it('with keepUsers, removes tables and games but keeps accounts and sign-ins', async () => {
    server = await startServer();
    const { host, clients: players } = await tableOf(server, 2);
    clients.push(...players);
    await startGame(host, players);
    await server.close();
    server = null;

    await clearDatabase(TEST_DATABASE_URL, { keepUsers: true });
    for (const t of ['tables', 'table_players', 'games', 'game_events']) {
      expect(await query(`select * from ${t}`), t).toHaveLength(0);
    }
    expect(await query('select * from users')).toHaveLength(2);
    expect(await query('select * from sessions')).toHaveLength(2);

    // Everyone is still signed in, and no longer at a table.
    server = await startServer();
    const again = await Client.connect(server, host.name, { cookie: host.cookie, id: host.id });
    clients.push(again);
    expect(again.state).toBeNull();

    await server.close();
    server = null;
    await clearDatabase(TEST_DATABASE_URL);
    expect(await query('select * from users')).toHaveLength(0);
    expect(await query('select * from sessions')).toHaveLength(0);
  });
});
