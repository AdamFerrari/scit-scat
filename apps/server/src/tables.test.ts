import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase } from './test/database.ts';
import { Client, startGame, startServer, tableOf, type TestServer } from './test/harness.ts';

let server: TestServer;
const clients: Client[] = [];

beforeEach(async () => {
  await resetDatabase();
  server = await startServer();
});
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await server.close();
});

async function connect(name: string): Promise<Client> {
  const client = await Client.connect(server, name);
  clients.push(client);
  return client;
}

async function table(count: number, name = 'Friday Game') {
  const result = await tableOf(server, count, name);
  clients.push(...result.clients);
  return result;
}

describe('creating a table', () => {
  it('creates a named table and seats the creator (decision 15)', async () => {
    const ann = await connect('Ann');
    await ann.ok('table:create', { name: '  Friday   Game ' });
    expect(ann.state).toMatchObject({
      name: 'Friday Game',
      status: 'lobby',
      creatorId: ann.id,
      youAreCreator: true,
      members: [{ id: ann.id, name: 'Ann', connected: true }],
      game: null,
    });
  });

  it('rejects names in use, ignoring case (goals; decision 17)', async () => {
    const ann = await connect('Ann');
    const bob = await connect('Bob');
    await ann.ok('table:create', { name: 'Friday Game' });
    expect(await bob.fails('table:create', { name: 'FRIDAY game' })).toBe('TABLE_NAME_TAKEN');
  });

  it('rejects invalid names', async () => {
    const ann = await connect('Ann');
    for (const name of ['', 'x', 'x'.repeat(33), '<script>', '-dash-first']) {
      expect(await ann.fails('table:create', { name }), name).toBe('INVALID_REQUEST');
    }
    expect(await ann.fails('table:create', { name: 'ok', extra: 1 })).toBe('INVALID_REQUEST');
    expect(await ann.fails('table:create', 'not an object')).toBe('INVALID_REQUEST');
  });

  it('an admin can only have one active table (decision 15)', async () => {
    const ann = await connect('Ann');
    await ann.ok('table:create', { name: 'One' });
    expect(await ann.fails('table:create', { name: 'Two' })).toBe('ALREADY_AT_TABLE');
  });
});

describe('joining a table', () => {
  it('players join by typing the table name, in any case', async () => {
    const { host } = await table(1);
    const bob = await connect('Bob');
    await bob.ok('table:join', { name: 'friday GAME' });
    await host.waitFor(() => host.state?.members.length === 2);
    expect(bob.state?.youAreCreator).toBe(false);
    expect(host.state?.members.map((m) => m.name)).toEqual(['Player 1', 'Bob']);
  });

  it('joining twice is harmless', async () => {
    const { guests } = await table(2);
    await guests[0]!.ok('table:join', { name: 'Friday Game' });
    expect(guests[0]!.state?.members).toHaveLength(2);
  });

  it('reports an unknown table', async () => {
    const bob = await connect('Bob');
    expect(await bob.fails('table:join', { name: 'Nope' })).toBe('TABLE_NOT_FOUND');
  });

  it('allows at most 8 players', async () => {
    await table(8);
    const ninth = await connect('Ninth');
    expect(await ninth.fails('table:join', { name: 'Friday Game' })).toBe('TABLE_FULL');
  });

  it('is blocked once play has started (goals)', async () => {
    const { host, clients: all } = await table(2);
    await startGame(host, all);
    const late = await connect('Late');
    expect(await late.fails('table:join', { name: 'Friday Game' })).toBe('TABLE_STARTED');
  });

  it('a user can only be at one active table (decision 9)', async () => {
    await table(1, 'Table A');
    const other = await connect('Other');
    await other.ok('table:create', { name: 'Table B' });
    expect(await other.fails('table:join', { name: 'Table A' })).toBe('ALREADY_AT_TABLE');
  });
});

describe('leaving the lobby (decision 18)', () => {
  it('a player who leaves is simply removed', async () => {
    const { host, guests } = await table(3);
    const [bob] = guests;
    await bob!.ok('table:leave');
    expect(bob!.state).toBeNull();
    expect(bob!.departures).toEqual(['left']);
    await host.waitFor(() => host.state?.members.length === 2);
  });

  it('if the creator leaves, the table is cancelled and its name freed', async () => {
    const { host, guests } = await table(2);
    await host.ok('table:leave');
    expect(host.state).toBeNull();
    await guests[0]!.waitFor(() => guests[0]!.state?.status === 'cancelled');
    const someoneElse = await connect('Someone');
    await someoneElse.ok('table:create', { name: 'Friday Game' });
  });

  it('leaving when not at a table is an error', async () => {
    const ann = await connect('Ann');
    expect(await ann.fails('table:leave')).toBe('NOT_AT_TABLE');
  });
});

describe('creator controls', () => {
  it('only the creator can start, and only with at least 2 players (decision 10)', async () => {
    const { host, guests } = await table(2);
    expect(await guests[0]!.fails('table:start')).toBe('NOT_CREATOR');

    const solo = await connect('Solo');
    await solo.ok('table:create', { name: 'Solo Table' });
    expect(await solo.fails('table:start')).toBe('NOT_ENOUGH_PLAYERS');

    await host.ok('table:start');
    expect(await host.fails('table:start')).toBe('TABLE_STARTED');
  });

  it('kicking in the lobby removes the player', async () => {
    const { host, guests } = await table(3);
    const [bob] = guests;
    await host.ok('table:kick', { playerId: bob!.id });
    await bob!.waitFor(() => bob!.state === null);
    expect(bob!.departures).toEqual(['kicked']);
    expect(host.state?.members).toHaveLength(2);
  });

  it('only the creator can kick, and not themselves', async () => {
    const { host, guests } = await table(3);
    expect(await guests[0]!.fails('table:kick', { playerId: guests[1]!.id })).toBe('NOT_CREATOR');
    expect(await host.fails('table:kick', { playerId: host.id })).toBe('CANNOT_KICK_SELF');
    expect(await host.fails('table:kick', { playerId: 'nobody' })).toBe('NOT_A_PLAYER');
  });

  it('cancelling the lobby frees the name; members see it was cancelled', async () => {
    const { host, guests } = await table(2);
    expect(await guests[0]!.fails('table:cancel')).toBe('NOT_CREATOR');
    await host.ok('table:cancel');
    await guests[0]!.waitFor(() => guests[0]!.state?.status === 'cancelled');
    // Joining a new table moves you on from the cancelled one.
    await guests[0]!.ok('table:create', { name: 'Friday Game' });
    expect(guests[0]!.state?.status).toBe('lobby');
  });
});

describe('presence', () => {
  it('members see when someone disconnects and reconnects (decision 21)', async () => {
    const { host, guests } = await table(2);
    const bob = guests[0]!;
    bob.close();
    await host.waitFor(() => host.state?.members[1]?.connected === false);

    const again = await Client.connect(server, 'Bob', { cookie: bob.cookie, id: bob.id });
    clients.push(again);
    expect(again.state?.name).toBe('Friday Game');
    await host.waitFor(() => host.state?.members[1]?.connected === true);
  });

  it('a second tab gets the same state', async () => {
    const { host } = await table(2);
    const tab = await Client.connect(server, 'Player 1', { cookie: host.cookie, id: host.id });
    clients.push(tab);
    expect(tab.state?.id).toBe(host.state?.id);
    expect(tab.state?.youAreCreator).toBe(true);
  });
});

describe('rate limits', () => {
  it('a user who sends too many table requests is told to slow down', async () => {
    await server.close();
    server = await startServer({ RATE_LIMIT_TABLE: '3' });
    const ann = await connect('Ann');
    for (let i = 0; i < 3; i++) {
      expect(await ann.fails('table:join', { name: 'Nope' })).toBe('TABLE_NOT_FOUND');
    }
    expect(await ann.fails('table:join', { name: 'Nope' })).toBe('RATE_LIMITED');
    // Other users have their own allowance.
    const bob = await connect('Bob');
    expect(await bob.fails('table:join', { name: 'Nope' })).toBe('TABLE_NOT_FOUND');
  });

  it('limits game moves too, per user across all their tabs', async () => {
    await server.close();
    server = await startServer({ RATE_LIMIT_MOVES: '2' });
    const { host, clients: all } = await table(2);
    const tab = await Client.connect(server, host.name, { cookie: host.cookie, id: host.id });
    clients.push(tab);
    const payload = { version: 99, move: { type: 'deal' } };
    expect(await host.fails('game:action', payload)).toBe('GAME_NOT_STARTED');
    expect(await tab.fails('game:action', payload)).toBe('GAME_NOT_STARTED');
    expect(await host.fails('game:action', payload)).toBe('RATE_LIMITED');
    expect(await all[1]!.fails('game:action', payload)).toBe('GAME_NOT_STARTED');
  });
});
