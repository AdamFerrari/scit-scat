import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io } from 'socket.io-client';
import { HealthResponse } from '@scit-scat/protocol';
import { loadConfig } from './config.ts';
import { resetDatabase } from './test/database.ts';
import { Client, login, startServer, type TestServer } from './test/harness.ts';

const PROD = {
  NODE_ENV: 'production',
  COOKIE_SECRET: 'a-real-production-secret-that-is-long-enough',
  PUBLIC_URL: 'https://scitscat.example',
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  OWNER_EMAIL: 'Owner@Example.com',
};

describe('HTTP', () => {
  let server: TestServer;
  beforeAll(async () => {
    await resetDatabase();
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

  it('tells the login page which sign-in methods exist', async () => {
    const res = await fetch(`${server.url}/api/auth/options`);
    expect(await res.json()).toEqual({ google: false, devLogin: true });
  });
});

describe('Socket.IO handshake', () => {
  let server: TestServer;
  beforeAll(async () => {
    await resetDatabase();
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

  it('rejects connections without a session', async () => {
    expect(await connectError({ transports: ['websocket'] })).toBe('NOT_LOGGED_IN');
    expect(
      await connectError({ transports: ['websocket'], extraHeaders: { cookie: 'sid=made-up' } }),
    ).toBe('NOT_LOGGED_IN');
  });

  it('rejects connections from another site', async () => {
    const { cookie } = await login(server.url, 'Ann');
    const result = await connectError({
      transports: ['polling'],
      extraHeaders: { cookie, origin: 'https://evil.example' },
    });
    expect(result).not.toBe('connected');
  });

  it('accepts a signed-in user and sends their (empty) table state', async () => {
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
      DEV_LOGIN: false,
      googleLogin: false,
      secureCookies: false,
    });
  });

  it('rejects an invalid port', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/Invalid environment configuration/);
  });

  it('accepts a complete production configuration', () => {
    const config = loadConfig(PROD);
    expect(config).toMatchObject({ googleLogin: true, secureCookies: true, DEV_LOGIN: false });
    expect(config.OWNER_EMAIL).toBe('owner@example.com');
  });

  it.each([
    ['COOKIE_SECRET', { COOKIE_SECRET: undefined }],
    ['DEV_LOGIN', { DEV_LOGIN: 'true' }],
    ['PUBLIC_URL', { PUBLIC_URL: 'http://scitscat.example' }],
    ['GOOGLE_CLIENT_ID', { GOOGLE_CLIENT_SECRET: undefined }],
    ['GOOGLE_TOKEN_URL', { GOOGLE_TOKEN_URL: 'http://fake.example/token' }],
    ['OWNER_EMAIL', { OWNER_EMAIL: undefined }],
  ])('refuses to start in production with a bad %s', (key, change) => {
    expect(() => loadConfig({ ...PROD, ...change })).toThrow(new RegExp(key));
  });
});
