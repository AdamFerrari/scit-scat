import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase } from './test/database.ts';
import { startServer, type TestServer } from './test/harness.ts';

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const ISSUER = 'https://accounts.google.com';

/** A stand-in for Google's token endpoint. */
class FakeGoogle {
  server: Server;
  url = '';
  /** The PKCE challenge from the authorization request; the token request must match it. */
  expectedChallenge = '';
  /** Claims to put in the next ID token (merged over sensible defaults). */
  claims: Record<string, unknown> = {};
  nonce = '';
  lastRequest: URLSearchParams | null = null;

  constructor() {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const form = new URLSearchParams(body);
        this.lastRequest = form;
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (form.get('code') !== 'good-code' || challenge !== this.expectedChallenge) {
          res.writeHead(400).end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        const claims = {
          iss: ISSUER,
          aud: CLIENT_ID,
          exp: Math.floor(Date.now() / 1000) + 3600,
          sub: 'google-123',
          email: 'Ann@Example.com',
          email_verified: true,
          nonce: this.nonce,
          name: 'Ann Example',
          given_name: 'Ann',
          ...this.claims,
        };
        const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
        const idToken = `${part({ alg: 'RS256' })}.${part(claims)}.signature`;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id_token: idToken, access_token: 'x' }));
      });
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

let google: FakeGoogle;
let server: TestServer;

beforeEach(async () => {
  await resetDatabase();
  google = new FakeGoogle();
  await google.start();
  server = await startServer({
    DEV_LOGIN: 'false',
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: 'test-secret',
    GOOGLE_AUTH_URL: 'https://accounts.google.test/auth',
    GOOGLE_TOKEN_URL: `${google.url}/token`,
    PUBLIC_URL: 'http://localhost:5173',
  });
});
afterEach(async () => {
  await server.close();
  await google.stop();
});

/** Start sign-in: returns Google's authorization URL and the handshake cookie. */
async function begin(): Promise<{ authorize: URL; cookie: string }> {
  const res = await fetch(`${server.url}/auth/google`, { redirect: 'manual' });
  expect(res.status).toBe(302);
  const authorize = new URL(res.headers.get('location') ?? '');
  const cookie = res.headers.getSetCookie()[0]?.split(';')[0] ?? '';
  google.expectedChallenge = authorize.searchParams.get('code_challenge') ?? '';
  google.nonce = authorize.searchParams.get('nonce') ?? '';
  return { authorize, cookie };
}

/** Google redirects back to us. Returns where we send the browser, and any session cookie. */
async function callback(query: Record<string, string>, cookie: string) {
  const res = await fetch(`${server.url}/auth/google/callback?${new URLSearchParams(query)}`, {
    redirect: 'manual',
    headers: { cookie },
  });
  const session = res.headers
    .getSetCookie()
    .find((c) => c.startsWith('sid='))
    ?.split(';')[0];
  return { status: res.status, location: res.headers.get('location'), session };
}

describe('Google sign-in', () => {
  it('sends the browser to Google with PKCE, state, nonce and our callback URL', async () => {
    const { authorize, cookie } = await begin();
    expect(authorize.origin + authorize.pathname).toBe('https://accounts.google.test/auth');
    const p = authorize.searchParams;
    expect(p.get('client_id')).toBe(CLIENT_ID);
    expect(p.get('redirect_uri')).toBe('http://localhost:5173/auth/google/callback');
    expect(p.get('response_type')).toBe('code');
    expect(p.get('scope')).toBe('openid email profile');
    expect(p.get('code_challenge_method')).toBe('S256');
    expect(p.get('state')).toHaveLength(43);
    expect(p.get('nonce')).toHaveLength(43);
    expect(cookie).toMatch(/^google_oauth=/);
  });

  it('signs the user in and creates their account as a player', async () => {
    const { authorize, cookie } = await begin();
    const result = await callback(
      { code: 'good-code', state: authorize.searchParams.get('state')! },
      cookie,
    );
    expect(result).toMatchObject({ status: 302, location: '/' });
    expect(result.session).toBeTruthy();
    expect(google.lastRequest?.get('client_secret')).toBe('test-secret');

    const me = await fetch(`${server.url}/api/me`, { headers: { cookie: result.session! } });
    expect(await me.json()).toMatchObject({
      name: 'Ann',
      email: 'ann@example.com',
      role: 'player',
      isAdmin: false,
    });
  });

  it('signing in again finds the same account', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const { authorize, cookie } = await begin();
      const { session } = await callback(
        { code: 'good-code', state: authorize.searchParams.get('state')! },
        cookie,
      );
      const me = (await (
        await fetch(`${server.url}/api/me`, { headers: { cookie: session! } })
      ).json()) as {
        id: string;
      };
      ids.push(me.id);
    }
    expect(ids[0]).toBe(ids[1]);
  });

  const rejects = async (
    claims: Record<string, unknown>,
    query?: (state: string) => Record<string, string>,
  ) => {
    google.claims = claims;
    const { authorize, cookie } = await begin();
    const state = authorize.searchParams.get('state')!;
    const result = await callback(query ? query(state) : { code: 'good-code', state }, cookie);
    expect(result.location).toBe('/?login_error=google');
    expect(result.session).toBeUndefined();
  };

  it('rejects a mismatched state (a forged callback)', () =>
    rejects({}, () => ({ code: 'good-code', state: 'forged' })));
  it('rejects a code Google refuses', () => rejects({}, (state) => ({ code: 'bad-code', state })));
  it('rejects the user cancelling at Google', () =>
    rejects({}, (state) => ({ error: 'access_denied', state })));
  it('rejects an unverified email', () => rejects({ email_verified: false }));
  it('rejects a token meant for another app', () => rejects({ aud: 'someone-else' }));
  it('rejects a token from another issuer', () => rejects({ iss: 'https://evil.example' }));
  it('rejects an expired token', () => rejects({ exp: Math.floor(Date.now() / 1000) - 60 }));
  it('rejects a replayed token (wrong nonce)', () => rejects({ nonce: 'old-nonce' }));

  it('rejects a callback without the handshake cookie', async () => {
    const { authorize } = await begin();
    const result = await callback(
      { code: 'good-code', state: authorize.searchParams.get('state')! },
      '',
    );
    expect(result.location).toBe('/?login_error=google');
  });

  it('is offered to the login page', async () => {
    const res = await fetch(`${server.url}/api/auth/options`);
    expect(await res.json()).toEqual({ google: true, devLogin: false });
  });
});
