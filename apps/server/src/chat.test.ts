import { Writable } from 'node:stream';
import postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase, TEST_DATABASE_URL } from './test/database.ts';
import { Client, startGame, startServer, tableOf, type TestServer } from './test/harness.ts';

let server: TestServer;
const clients: Client[] = [];

beforeEach(async () => {
  await resetDatabase();
  // Tests send faster than people type; the rate limit has its own test.
  server = await startServer({ RATE_LIMIT_CHAT: '0' });
});
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await server.close();
});

async function table(count: number, name?: string) {
  const result = await tableOf(server, count, name);
  clients.push(...result.clients);
  return result;
}

async function sql<T>(run: (db: postgres.Sql) => Promise<T>): Promise<T> {
  const db = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

const say = (client: Client, text: string) => client.ok('chat:send', { text });
const texts = (messages: { text: string }[] | null) => messages?.map((m) => m.text);

describe('who sees chat', () => {
  it('everyone at the table, in the lobby, and nobody else', async () => {
    const { host, guests, clients: all } = await table(3);
    const elsewhere = await Client.connect(server, 'Elsewhere');
    const homeless = await Client.connect(server, 'No Table');
    clients.push(elsewhere, homeless);
    await elsewhere.ok('table:create', { name: 'Another Table' });

    await say(guests[0]!, 'starting soon?');
    await say(host, 'two minutes');
    await Promise.all(all.map((c) => c.waitFor(() => c.chat.length === 2)));
    for (const c of all) expect(texts(c.chat)).toEqual(['starting soon?', 'two minutes']);
    expect(host.chat[0]).toMatchObject({ fromId: guests[0]!.id, name: 'Player 2' });
    expect(elsewhere.chat).toEqual([]);
    expect(homeless.chat).toEqual([]);
    expect(await homeless.fails('chat:send', { text: 'hello?' })).toBe('NOT_AT_TABLE');
  });

  it('players who are out can still chat, and so can everyone once the game is over', async () => {
    const { host, guests, clients: all } = await table(3);
    await startGame(host, all);
    await guests[0]!.ok('game:resign');
    await say(guests[0]!, 'good luck');
    await host.waitFor(() => host.chat.length === 1);
    await host.ok('table:cancel');
    await say(guests[1]!, 'good game');
    await host.waitFor(() => host.chat.length === 2);
  });

  it('someone who was removed neither gets messages nor can send them', async () => {
    const { host, guests } = await table(3);
    await host.ok('table:kick', { playerId: guests[0]!.id });
    await say(host, 'now then');
    await guests[1]!.waitFor(() => guests[1]!.chat.length === 1);
    expect(guests[0]!.chat).toEqual([]);
    expect(await guests[0]!.fails('chat:send', { text: 'hey' })).toBe('NOT_AT_TABLE');
  });
});

describe('what can be sent', () => {
  it('tidies spaces and allows emoji, accents and markup (as plain text)', async () => {
    const { host } = await table(1);
    for (const text of ['  nice   knock ', '👩‍💻👍🏽', 'olé', '<b>hi</b>', '🃏']) await say(host, text);
    await host.waitFor(() => host.chat.length === 5);
    expect(texts(host.chat)).toEqual(['nice knock', '👩‍💻👍🏽', 'olé', '<b>hi</b>', '🃏']);
  });

  it('refuses blank, over-long and unprintable messages', async () => {
    const { host } = await table(1);
    for (const text of ['', '   ', '​', 'x'.repeat(201), 'a\u0000b', 'a‮b', 'a\uD800']) {
      expect(await host.fails('chat:send', { text }), JSON.stringify(text)).toBe('INVALID_REQUEST');
    }
    expect(await host.fails('chat:send', { text: 5 })).toBe('INVALID_REQUEST');
    await say(host, 'x'.repeat(200));
  });

  it('limits how fast each user can send, without using up their moves', async () => {
    await server.close();
    server = await startServer({ RATE_LIMIT_CHAT: '2' });
    const { host, guests, clients: all } = await table(2);
    await say(host, 'one');
    await say(host, 'two');
    expect(await host.fails('chat:send', { text: 'three' })).toBe('RATE_LIMITED');
    await say(guests[0]!, 'mine is separate');
    await startGame(host, all);
  });
});

describe('history', () => {
  it('is sent when you join and when you reconnect, up to the last 50 messages', async () => {
    const { host } = await table(1, 'Chatty');
    for (let i = 1; i <= 52; i++) await say(host, `message ${i}`);

    const late = await Client.connect(server, 'Late');
    clients.push(late);
    await late.ok('table:join', { name: 'Chatty' });
    await late.waitFor(() => late.history !== null);
    expect(late.history).toHaveLength(50);
    expect(late.history?.[0]?.text).toBe('message 3');
    expect(late.history?.at(-1)?.text).toBe('message 52');

    late.close();
    const again = await Client.connect(server, 'Late', { cookie: late.cookie, id: late.id });
    clients.push(again);
    await again.waitFor(() => again.history !== null);
    expect(again.history).toEqual(late.history);
  });

  it('survives a server restart', async () => {
    const { host, guests } = await table(2);
    await say(host, 'before');
    await say(guests[0]!, 'the restart');
    await host.waitFor(() => host.chat.length === 2);
    host.close();
    await server.close();
    server = await startServer();
    const again = await Client.connect(server, host.name, { cookie: host.cookie, id: host.id });
    clients.push(again);
    await again.waitFor(() => again.history !== null);
    expect(again.history).toEqual(host.chat);
  });

  it('is deleted 30 days after the table ends, and not before', async () => {
    const chatAt = async (name: string, endedDaysAgo: number | null) => {
      const host = await Client.connect(server, `Host of ${name}`.slice(0, 24));
      clients.push(host);
      await host.ok('table:create', { name });
      await say(host, name);
      if (endedDaysAgo === null) return;
      await host.ok('table:cancel');
      await sql(
        (db) => db`update tables set ended_at = now() - ${endedDaysAgo} * interval '1 day'
                   where name = ${name}`,
      );
    };
    await chatAt('Old', 31);
    await chatAt('Recent', 29);
    await chatAt('Active', null);
    await server.close();
    server = await startServer(); // prunes at startup, and hourly

    const left = () =>
      sql(async (db) => (await db`select text from chat_messages order by id`).map((r) => r.text));
    await expect.poll(left).toEqual(['Recent', 'Active']);
    expect(await sql((db) => db`select * from tables`)).toHaveLength(3); // game records stay
  });
});

describe('logs', () => {
  it('never contain chat or cards, even when saving them fails', async () => {
    let logs = '';
    const logStream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        logs += chunk.toString();
        done();
      },
    });
    await server.close();
    server = await startServer({ LOG_LEVEL: 'trace' }, { logStream });
    const { host, clients: all } = await table(2);
    await say(host, 'private-words');
    await startGame(host, all);
    await host.waitFor(() => host.chat.length === 1);

    await sql((db) => db`alter table chat_messages rename to chat_messages_away`);
    await sql((db) => db`alter table games rename to games_away`);
    try {
      // A message that can't be saved isn't sent, and the sender is told.
      expect(await host.fails('chat:send', { text: 'secret-words' })).toBe('INTERNAL');
      // A move carries on from memory.
      const dealer = all.find((p) => p.game?.you?.legalActions.includes('deal'))!;
      await dealer.move({ type: 'deal' });
    } finally {
      await sql((db) => db`alter table chat_messages_away rename to chat_messages`);
      await sql((db) => db`alter table games_away rename to games`);
    }
    expect(host.chat).toHaveLength(1);
    expect(logs).toContain('Database query failed: relation \\"chat_messages\\" does not exist');
    expect(logs).toContain('Database query failed: relation \\"games\\" does not exist');
    expect(logs).not.toContain('private-words');
    expect(logs).not.toContain('secret-words');
    expect(logs).not.toMatch(/\brank\b|\bsuit\b/);
  });
});
