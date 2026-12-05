import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io } from 'socket.io-client';
import { HealthResponse } from '@scit-scat/protocol';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { Client, login, startServer, type TestServer } from './test/harness.ts';

const PROD_SECRET = 'a-real-production-secret-that-is-long-enough';

describe('HTTP', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(() => server.close());

  it('GET /healthz returns a valid health response', async () => {
    const res = await fetch(`${server.url}/healthz`);
    expect(res.status).toBe(200);
    expect(HealthResponse.safeParse(await res.json()).success).toBe(true);
  });

  it('returns 404 for unknown routes', async () => {
    expect((await fetch(`${server.url}/nope`)).status).toBe(404);
  });

  it('dev login sets a signed, httpOnly cookie that /api/me accepts', async () => {
    const res = await fetch(`${server.url}/api/dev/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '  Ann   Lee ' }),
    });
    expect(res.status).toBe(200);
    const setCookie = res.headers.getSetCookie()[0] ?? '';
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);

    const cookie = setCookie.split(';')[0] ?? '';
    const me = await fetch(`${server.url}/api/me`, { headers: { cookie } });
    expect(await me.json()).toMatchObject({ name: 'Ann Lee' });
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

  it('/api/me rejects missing and forged cookies', async () => {
    expect((await fetch(`${server.url}/api/me`)).status).toBe(401);
    const forged = `dev_user=${encodeURIComponent(JSON.stringify({ id: 'x', name: 'Mallory' }))}`;
    expect((await fetch(`${server.url}/api/me`, { headers: { cookie: forged } })).status).toBe(401);

    const { cookie } = await login(server.url, 'Ann');
    const tampered = cookie.replace(
      /dev_user=[^.]*/,
      'dev_user=' + encodeURIComponent('{"id":"y","name":"Eve"}'),
    );
    expect((await fetch(`${server.url}/api/me`, { headers: { cookie: tampered } })).status).toBe(
      401,
    );
  });
});

describe('Socket.IO handshake', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(() => server.close());

  const connectError = (options: Parameters<typeof io>[1]) =>
    new Promise<string>((resolve) => {
      const socket = io(server.url, { forceNew: true, reconnection: false, ...options });
      socket.on('connect', () => {
        socket.disconnect();
        resolve('connected');
      });
      socket.on('connect_error', (err) => {
        socket.disconnect();
        resolve(err.message);
      });
    });

  it('rejects connections without a login', async () => {
    expect(await connectError({ transports: ['websocket'] })).toBe('NOT_LOGGED_IN');
  });

  it('rejects connections from another site', async () => {
    const { cookie } = await login(server.url, 'Ann');
    const result = await connectError({
      transports: ['polling'],
      extraHeaders: { cookie, origin: 'https://evil.example' },
    });
    expect(result).not.toBe('connected');
  });

  it('accepts a logged-in user and sends their (empty) table state', async () => {
    const client = await Client.connect(server, 'Ann');
    expect(client.state).toBeNull();
    client.close();
  });
});

describe('configuration', () => {
  it('applies defaults', () => {
    expect(loadConfig({})).toMatchObject({
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: 3000,
      AUTO_DEAL_MS: 30_000,
      devLogin: true,
    });
  });

  it('rejects an invalid port', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/Invalid environment configuration/);
  });

  it('requires a real cookie secret in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/COOKIE_SECRET/);
    expect(loadConfig({ NODE_ENV: 'production', COOKIE_SECRET: PROD_SECRET }).devLogin).toBe(false);
  });

  it('never offers the dev login in production', async () => {
    const app = await buildApp(loadConfig({ NODE_ENV: 'production', COOKIE_SECRET: PROD_SECRET }));
    app.log.level = 'silent';
    const res = await app.inject({
      method: 'POST',
      url: '/api/dev/login',
      payload: { name: 'Ann' },
    });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});
