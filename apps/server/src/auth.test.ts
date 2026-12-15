import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase, TEST_DATABASE_URL } from './test/database.ts';
import { Client, login, startServer, type TestServer } from './test/harness.ts';
import postgres from 'postgres';

const OWNER = 'Owner';
let server: TestServer;
const clients: Client[] = [];

beforeEach(async () => {
  await resetDatabase();
  // Dev-login users get an email derived from their name; make "Owner" the owner.
  server = await startServer({ OWNER_EMAIL: await devEmail(OWNER) });
});
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await server.close();
});

/** Log in once to learn the email the dev login assigns to a name. */
async function devEmail(name: string): Promise<string> {
  const temp = await startServer();
  const { cookie } = await login(temp.url, name);
  const me = (await (await fetch(`${temp.url}/api/me`, { headers: { cookie } })).json()) as {
    email: string;
  };
  await temp.close();
  return me.email;
}

const api = (path: string, cookie: string, init: RequestInit = {}) =>
  fetch(`${server.url}${path}`, {
    ...init,
    headers: {
      cookie,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
  });

describe('sessions', () => {
  it('a login cookie is httpOnly, SameSite=Lax, and lets /api/me find you', async () => {
    const res = await fetch(`${server.url}/api/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '  Ann   Lee ' }),
    });
    const setCookie = res.headers.getSetCookie()[0] ?? '';
    expect(setCookie).toMatch(/^sid=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    const me = await api('/api/me', setCookie.split(';')[0] ?? '');
    expect(await me.json()).toMatchObject({ name: 'Ann Lee', role: 'player', isAdmin: false });
  });

  it('the database stores only a hash of the session token', async () => {
    const { cookie } = await login(server.url, 'Ann');
    const token = cookie.split('=')[1] ?? '';
    const sql = postgres(TEST_DATABASE_URL, { max: 1 });
    const rows = await sql`select token_hash from sessions`;
    await sql.end();
    const hashes = rows.map((r) => String(r.token_hash));
    expect(hashes.some((h) => h.includes(token))).toBe(false);
    expect(hashes).toContain(createHash('sha256').update(token).digest('hex'));
  });

  it('unknown and expired sessions are rejected', async () => {
    expect((await api('/api/me', 'sid=not-a-real-token')).status).toBe(401);
    const { cookie } = await login(server.url, 'Ann');
    const sql = postgres(TEST_DATABASE_URL, { max: 1 });
    await sql`update sessions set expires_at = now() - interval '1 minute'`;
    await sql.end();
    expect((await api('/api/me', cookie)).status).toBe(401);
  });

  it('logging out ends the session', async () => {
    const { cookie } = await login(server.url, 'Ann');
    expect((await api('/auth/logout', cookie, { method: 'POST' })).status).toBe(200);
    expect((await api('/api/me', cookie)).status).toBe(401);
  });

  it('each login gets a new session', async () => {
    const first = await login(server.url, 'Ann');
    const second = await login(server.url, 'Ann');
    expect(first.cookie).not.toBe(second.cookie);
    expect(first.id).toBe(second.id);
  });

  it('dev login rejects bad names', async () => {
    for (const name of ['', '   ', 'x'.repeat(25), 'bad\u0007name']) {
      const res = await fetch(`${server.url}/api/dev/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      expect(res.status, JSON.stringify(name)).toBe(400);
    }
  });

  it('dev login does not exist unless DEV_LOGIN is on', async () => {
    const plain = await startServer({ DEV_LOGIN: 'false' });
    const res = await fetch(`${plain.url}/api/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ann' }),
    });
    expect(res.status).toBe(404);
    await plain.close();
  });
});

describe('cross-site request protection', () => {
  it('refuses state-changing requests from another site', async () => {
    const { cookie } = await login(server.url, 'Ann');
    const res = await api('/auth/logout', cookie, {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.status).toBe(403);
    expect((await api('/api/me', cookie)).status).toBe(200); // still signed in
  });

  it('allows them from our own origin', async () => {
    const { cookie } = await login(server.url, 'Ann');
    const res = await api('/auth/logout', cookie, {
      method: 'POST',
      headers: { origin: server.url },
    });
    expect(res.status).toBe(200);
  });
});

describe('roles', () => {
  it('players cannot create tables; admins can (goals)', async () => {
    const player = await Client.connect(server, 'Pat', await login(server.url, 'Pat', false));
    clients.push(player);
    expect(await player.fails('table:create', { name: 'My Table' })).toBe('NOT_ADMIN');

    const admin = await Client.connect(server, 'Ada', await login(server.url, 'Ada', true));
    clients.push(admin);
    await admin.ok('table:create', { name: 'My Table' });
    await player.ok('table:join', { name: 'My Table' });
  });

  it('the owner is always an admin', async () => {
    const owner = await login(server.url, OWNER, false);
    const me = await (await api('/api/me', owner.cookie)).json();
    expect(me).toMatchObject({ isOwner: true, isAdmin: true, role: 'player' });
  });
});

describe("the owner's user management", () => {
  it('only the owner can list users and change roles', async () => {
    const pat = await login(server.url, 'Pat', false);
    const ada = await login(server.url, 'Ada', true);
    expect((await api('/api/admin/users', 'sid=nope')).status).toBe(401);
    expect((await api('/api/admin/users', pat.cookie)).status).toBe(403);
    expect((await api('/api/admin/users', ada.cookie)).status).toBe(403);
    const change = await api(`/api/admin/users/${pat.id}/role`, ada.cookie, {
      method: 'PUT',
      body: JSON.stringify({ role: 'admin' }),
    });
    expect(change.status).toBe(403);
  });

  it('the owner sees every user and can promote a player, who can then create a table', async () => {
    const owner = await login(server.url, OWNER);
    const pat = await login(server.url, 'Pat', false);
    const patClient = await Client.connect(server, 'Pat', pat);
    clients.push(patClient);
    expect(await patClient.fails('table:create', { name: 'Pats Table' })).toBe('NOT_ADMIN');

    const list = (await (await api('/api/admin/users', owner.cookie)).json()) as {
      name: string;
      role: string;
      isOwner: boolean;
    }[];
    expect(list.map((u) => [u.name, u.role, u.isOwner])).toEqual([
      ['Owner', 'admin', true],
      ['Pat', 'player', false],
    ]);

    const res = await api(`/api/admin/users/${pat.id}/role`, owner.cookie, {
      method: 'PUT',
      body: JSON.stringify({ role: 'admin' }),
    });
    expect(await res.json()).toMatchObject({ id: pat.id, role: 'admin', isAdmin: true });
    // No need to sign in again.
    await patClient.ok('table:create', { name: 'Pats Table' });
  });

  it('shows the owner who is playing a game right now', async () => {
    const owner = await login(server.url, OWNER);
    const pat = await login(server.url, 'Pat', false);
    const patClient = await Client.connect(server, 'Pat', pat);
    clients.push(patClient);
    const playing = async () => {
      const list = (await (await api('/api/admin/users', owner.cookie)).json()) as {
        name: string;
        playing: unknown;
      }[];
      return list.find((u) => u.name === 'Pat')?.playing;
    };
    expect(await playing()).toBeNull();
    await patClient.ok('solo:start', { opponents: 1 });
    expect(await playing()).toEqual({ singlePlayer: true, tableName: 'Pat // single player' });
  });

  it('shows the owner when each user last finished a game, but not one that was cancelled', async () => {
    const owner = await login(server.url, OWNER);
    const pat = await login(server.url, 'Pat', false);
    const patClient = await Client.connect(server, 'Pat', pat);
    clients.push(patClient);
    const lastGames = async () => {
      const list = (await (await api('/api/admin/users', owner.cookie)).json()) as {
        name: string;
        lastGameAt: string | null;
      }[];
      return Object.fromEntries(list.map((u) => [u.name, u.lastGameAt]));
    };
    await patClient.ok('solo:start', { opponents: 1 });
    await patClient.ok('table:cancel');
    expect(await lastGames()).toEqual({ Owner: null, Pat: null });

    await patClient.ok('solo:start', { opponents: 2 });
    const sql = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
    try {
      await sql`update tables set status = 'finished', ended_at = '2026-12-01T10:00:00Z'
                where status = 'playing'`;
    } finally {
      await sql.end();
    }
    expect(await lastGames()).toEqual({ Owner: null, Pat: '2026-12-01T10:00:00.000Z' });
  });

  it('rejects bad role changes', async () => {
    const owner = await login(server.url, OWNER);
    const pat = await login(server.url, 'Pat', false);
    const bad = await api(`/api/admin/users/${pat.id}/role`, owner.cookie, {
      method: 'PUT',
      body: JSON.stringify({ role: 'superuser' }),
    });
    expect(bad.status).toBe(400);
    const missing = await api(
      '/api/admin/users/00000000-0000-0000-0000-000000000000/role',
      owner.cookie,
      {
        method: 'PUT',
        body: JSON.stringify({ role: 'admin' }),
      },
    );
    expect(missing.status).toBe(404);
  });
});
