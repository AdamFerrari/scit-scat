import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import postgres from 'postgres';
import { io } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReadyResponse } from '@scit-scat/protocol';
import { resetDatabase, TEST_DATABASE_URL } from './test/database.ts';
import { Client, login, startGame, startServer, tableOf, type TestServer } from './test/harness.ts';

let servers: TestServer[] = [];
const clients: Client[] = [];

beforeEach(() => resetDatabase());
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
});

async function start(...args: Parameters<typeof startServer>): Promise<TestServer> {
  const server = await startServer(...args);
  servers.push(server);
  return server;
}

/** A tiny stand-in for the built web app. */
function fakeWebApp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scitscat-web-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Scit Scat</title>');
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'app-1234.js'), 'console.log(1)');
  return dir;
}

/** Production settings (with the test database and a fake web app). */
const production = () => ({
  NODE_ENV: 'production',
  DEV_LOGIN: 'false',
  COOKIE_SECRET: 'a-real-production-secret-that-is-long-enough',
  PUBLIC_URL: 'https://scitscat.example',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  OWNER_EMAIL: 'owner@example.com',
  TRUST_PROXY: '1',
  WEB_DIST: fakeWebApp(),
});

describe('security headers', () => {
  it('sends a strict content security policy and anti-framing headers', async () => {
    const server = await start();
    const res = await fetch(`${server.url}/api/auth/options`);
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).not.toContain('unsafe-eval');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
    expect(res.headers.get('strict-transport-security')).toBeNull(); // plain http in tests
  });

  it('in production: HSTS, and plain http is redirected to https (except health checks)', async () => {
    const server = await start(production());
    const https = await fetch(`${server.url}/healthz`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(https.headers.get('strict-transport-security')).toMatch(/max-age=31536000/);
    expect(https.headers.get('content-security-policy')).toContain('upgrade-insecure-requests');

    const http = await fetch(`${server.url}/some/page?x=1`, {
      headers: { 'x-forwarded-proto': 'http' },
      redirect: 'manual',
    });
    expect(http.status).toBe(301);
    expect(http.headers.get('location')).toBe('https://scitscat.example/some/page?x=1');
    const probe = await fetch(`${server.url}/healthz`, {
      headers: { 'x-forwarded-proto': 'http' },
    });
    expect(probe.status).toBe(200);
  });
});

describe('one canonical address in production', () => {
  it('sends page loads at another host name (www, the fly.dev name) to PUBLIC_URL', async () => {
    const server = await start(production());
    // The test server is reached as 127.0.0.1, which isn't scitscat.example.
    const res = await fetch(`${server.url}/?join=1`, {
      headers: { 'x-forwarded-proto': 'https' },
      redirect: 'manual',
    });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://scitscat.example/?join=1');
    const probe = await fetch(`${server.url}/readyz`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    expect(probe.status).toBe(200);
  });
});

describe('client IP behind a proxy', () => {
  it('rate limits by the header the proxy sets (Fly-Client-IP), not the connecting address', async () => {
    const server = await start({
      TRUST_PROXY: '1',
      CLIENT_IP_HEADER: 'Fly-Client-IP',
      RATE_LIMIT_HTTP: '2',
    });
    const from = (ip: string) =>
      fetch(`${server.url}/api/auth/options`, { headers: { 'fly-client-ip': ip } });
    expect((await from('203.0.113.1')).status).toBe(200);
    expect((await from('203.0.113.1')).status).toBe(200);
    expect((await from('203.0.113.1')).status).toBe(429);
    expect((await from('203.0.113.2')).status).toBe(200);
  });
});

describe('origin allow-list', () => {
  it('in production only PUBLIC_URL counts as our origin, for requests and sockets', async () => {
    const server = await start(production());
    const headers = { 'x-forwarded-proto': 'https' };
    const post = (origin: string) =>
      fetch(`${server.url}/auth/logout`, { method: 'POST', headers: { ...headers, origin } });
    expect((await post(server.url)).status).toBe(403); // matches Host, but isn't PUBLIC_URL
    expect((await post('https://evil.example')).status).toBe(403);
    expect((await post('https://scitscat.example')).status).toBe(200);

    const handshake = (origin: string) =>
      fetch(`${server.url}/socket.io/?EIO=4&transport=polling`, {
        headers: { ...headers, origin },
      });
    expect((await handshake('https://evil.example')).status).toBe(403);
    // Allowed past the origin check (then refused for having no session, inside Socket.IO).
    expect((await handshake('https://scitscat.example')).status).toBe(200);
  });
});

describe('sessions', () => {
  it('over https the cookie is __Host- prefixed and Secure', async () => {
    const server = await start({ PUBLIC_URL: 'https://scitscat.example' });
    const res = await fetch(`${server.url}/api/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ann' }),
    });
    const cookie = res.headers.getSetCookie()[0] ?? '';
    expect(cookie).toMatch(/^__Host-sid=/);
    expect(cookie).toMatch(/; Secure/i);
    expect(cookie).toMatch(/; Path=\//i);
    expect(cookie).not.toMatch(/Domain=/i);
  });

  it('signing in again replaces the browser’s old session', async () => {
    const server = await start();
    const first = await login(server.url, 'Ann');
    const res = await fetch(`${server.url}/api/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: first.cookie },
      body: JSON.stringify({ name: 'Ann' }),
    });
    expect(res.ok).toBe(true);
    const me = await fetch(`${server.url}/api/me`, { headers: { cookie: first.cookie } });
    expect(me.status).toBe(401);
  });

  it('signing out closes that session’s sockets, but not other devices’', async () => {
    const server = await start();
    const phone = await Client.connect(server, 'Ann');
    const laptop = await Client.connect(server, 'Ann', await login(server.url, 'Ann'));
    clients.push(phone, laptop);
    const closed = new Promise<string>((resolve) => phone.socket.on('disconnect', resolve));
    await fetch(`${server.url}/auth/logout`, { method: 'POST', headers: { cookie: phone.cookie } });
    expect(await closed).toBe('io server disconnect');
    expect(laptop.socket.connected).toBe(true);
  });

  it('expired sessions are pruned', async () => {
    const server = await start();
    await login(server.url, 'Ann');
    const sql = postgres(TEST_DATABASE_URL, { max: 1 });
    await sql`update sessions set expires_at = now() - interval '1 minute'`;
    await sql.end();
    // Pruning runs at startup (and hourly).
    await start();
    await expect
      .poll(async () => {
        const db = postgres(TEST_DATABASE_URL, { max: 1 });
        const rows = await db`select * from sessions`;
        await db.end();
        return rows.length;
      })
      .toBe(0);
  });
});

describe('per-IP rate limits', () => {
  it('limits sign-in attempts', async () => {
    const server = await start({ RATE_LIMIT_LOGIN: '2' });
    await login(server.url, 'Ann');
    await login(server.url, 'Bob');
    const res = await fetch(`${server.url}/api/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Cy' }),
    });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
  });

  it('limits HTTP requests overall, but never health checks', async () => {
    const server = await start({ RATE_LIMIT_HTTP: '3' });
    const statuses = [];
    for (let i = 0; i < 4; i++)
      statuses.push((await fetch(`${server.url}/api/auth/options`)).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    for (let i = 0; i < 5; i++) expect((await fetch(`${server.url}/healthz`)).status).toBe(200);
  });

  it('limits new socket connections', async () => {
    const server = await start({ RATE_LIMIT_SOCKETS: '2' });
    const session = await login(server.url, 'Ann');
    clients.push(await Client.connect(server, 'Ann', session));
    clients.push(await Client.connect(server, 'Ann', session));
    const third = await new Promise<string>((resolve) => {
      const socket = io(server.url, {
        transports: ['polling'],
        extraHeaders: { cookie: session.cookie },
        reconnection: false,
        forceNew: true,
      });
      socket.on('connect', () => resolve('connected'));
      socket.on('connect_error', (err) => {
        socket.disconnect();
        resolve(err.message);
      });
    });
    expect(third).not.toBe('connected');
  });
});

describe('health and readiness', () => {
  it('/readyz checks the database', async () => {
    const server = await start();
    const res = await fetch(`${server.url}/readyz`);
    expect(res.status).toBe(200);
    expect(ReadyResponse.parse(await res.json())).toEqual({
      status: 'ready',
      database: true,
      stopping: false,
    });
  });
});

describe('serving the web app', () => {
  it('serves the app with long-cached assets and a fresh index, for any page path', async () => {
    const server = await start({ WEB_DIST: fakeWebApp() });
    const index = await fetch(`${server.url}/`);
    expect(await index.text()).toContain('<title>Scit Scat</title>');
    expect(index.headers.get('cache-control')).toBe('no-cache');
    expect(index.headers.get('content-security-policy')).toContain("default-src 'self'");

    const asset = await fetch(`${server.url}/assets/app-1234.js`);
    expect(asset.headers.get('cache-control')).toContain('immutable');

    const page = await fetch(`${server.url}/table/whatever`, { headers: { accept: 'text/html' } });
    expect(await page.text()).toContain('<title>Scit Scat</title>');

    const api = await fetch(`${server.url}/api/nope`, { headers: { accept: 'text/html' } });
    expect(api.status).toBe(404);
  });
});

describe('logs', () => {
  /** Capture everything the server logs, at the most detailed level. */
  function capture(): { stream: Writable; text: () => string } {
    const chunks: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding, done) {
        chunks.push(chunk.toString());
        done();
      },
    });
    return { stream, text: () => chunks.join('') };
  }

  it('never contain session tokens, OAuth codes, or anyone’s cards', async () => {
    const logs = capture();
    const server = await start({ LOG_LEVEL: 'trace' }, { logStream: logs.stream });
    const { host, clients: players } = await tableOf(server, 3);
    clients.push(...players);
    await startGame(host, players);
    const dealer = players.find((p) => p.game?.you?.legalActions.includes('deal'))!;
    const { version } = await dealer.move({ type: 'deal' });
    await Promise.all(players.map((p) => p.synced(version!)));
    const current = players.find((p) => p.id === p.game?.currentPlayerId)!;
    await current.move({ type: 'drawStock' });
    await fetch(`${server.url}/auth/google/callback?code=secret-oauth-code&state=s`);
    await fetch(`${server.url}/api/client-errors`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'TypeError: oops', url: '/' }),
    });
    await host.ok('table:cancel');

    const text = logs.text();
    expect(text).toContain('game started');
    expect(text).toContain('game cancelled');
    expect(text).toContain('TypeError: oops');
    for (const p of players) {
      expect(text).not.toContain(p.cookie.split('=')[1]);
    }
    expect(text).not.toContain('secret-oauth-code');
    expect(text).not.toMatch(/"(hand|stock|rank|suit)"/);
  });
});
