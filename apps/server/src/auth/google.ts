import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.ts';
import { loginRateLimit } from '../http/security.ts';
import type { GoogleProfile } from './users.ts';

// Google sign-in: the OAuth 2.0 authorization-code flow with PKCE (RFC 7636) and OpenID Connect.
// The ID token comes straight from Google's token endpoint over TLS in exchange for a one-time
// code, so per OpenID Connect Core §3.1.3.7 its signature need not be checked; its claims are.

const HANDSHAKE_COOKIE = 'google_oauth';
const random = () => randomBytes(32).toString('base64url');
const s256 = (value: string) => createHash('sha256').update(value).digest('base64url');

const Handshake = z.object({ state: z.string(), verifier: z.string(), nonce: z.string() });

const Claims = z.object({
  iss: z.string(),
  aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number(),
  sub: z.string().min(1),
  email: z.string().email(),
  email_verified: z.literal(true, { error: 'email is not verified' }),
  nonce: z.string(),
  name: z.string().optional(),
  given_name: z.string().optional(),
  picture: z.string().url().optional(),
});

function decodeJwtPayload(jwt: string): unknown {
  const [, payload] = jwt.split('.');
  if (!payload) throw new Error('malformed ID token');
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
}

/** Check the ID token's claims and turn them into a profile. Throws if anything is off. */
export function verifyIdToken(idToken: string, config: Config, nonce: string): GoogleProfile {
  const claims = Claims.parse(decodeJwtPayload(idToken));
  const issuers = [config.GOOGLE_ISSUER, config.GOOGLE_ISSUER.replace(/^https:\/\//, '')];
  if (!issuers.includes(claims.iss)) throw new Error('wrong issuer');
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(config.GOOGLE_CLIENT_ID)) throw new Error('wrong audience');
  if (claims.exp * 1000 < Date.now()) throw new Error('ID token expired');
  if (claims.nonce !== nonce) throw new Error('nonce mismatch');
  const name = (claims.given_name ?? claims.name ?? claims.email.split('@')[0] ?? 'Player').slice(
    0,
    24,
  );
  return {
    sub: claims.sub,
    email: claims.email.toLowerCase(),
    name,
    avatarUrl: claims.picture ?? null,
  };
}

export function registerGoogleLogin(
  app: FastifyInstance,
  config: Config,
  signIn: (profile: GoogleProfile, request: FastifyRequest) => Promise<string>,
  setSessionCookie: (reply: FastifyReply, token: string) => void,
): void {
  const limited = { config: loginRateLimit(config) };
  const redirectUri = new URL('/auth/google/callback', config.PUBLIC_URL).toString();

  app.get('/auth/google', limited, async (_request, reply) => {
    const handshake = { state: random(), verifier: random(), nonce: random() };
    reply.setCookie(HANDSHAKE_COOKIE, JSON.stringify(handshake), {
      path: '/auth/google',
      httpOnly: true,
      sameSite: 'lax',
      secure: config.secureCookies,
      signed: true,
      maxAge: 10 * 60,
    });
    const url = new URL(config.GOOGLE_AUTH_URL);
    url.search = new URLSearchParams({
      client_id: config.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: handshake.state,
      nonce: handshake.nonce,
      code_challenge: s256(handshake.verifier),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return reply.redirect(url.toString());
  });

  app.get('/auth/google/callback', limited, async (request, reply) => {
    const failed = (reason: string) => {
      request.log.warn({ reason }, 'Google sign-in failed');
      return reply.redirect('/?login_error=google');
    };
    const query = z
      .object({
        code: z.string().optional(),
        state: z.string().optional(),
        error: z.string().optional(),
      })
      .safeParse(request.query);
    const raw = request.cookies[HANDSHAKE_COOKIE];
    reply.clearCookie(HANDSHAKE_COOKIE, { path: '/auth/google' });
    if (!query.success || query.data.error || !query.data.code || !raw)
      return failed('missing code or handshake');

    const unsigned = request.unsignCookie(raw);
    if (!unsigned.valid || !unsigned.value) return failed('bad handshake cookie');
    const handshake = Handshake.safeParse(JSON.parse(unsigned.value));
    if (!handshake.success || handshake.data.state !== query.data.state)
      return failed('state mismatch');

    let profile: GoogleProfile;
    try {
      const response = await fetch(config.GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: query.data.code,
          redirect_uri: redirectUri,
          client_id: config.GOOGLE_CLIENT_ID,
          client_secret: config.GOOGLE_CLIENT_SECRET,
          code_verifier: handshake.data.verifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        // Google's error code and description (e.g. invalid_client) say what's wrong; they
        // never contain the secret or the code.
        const problem = z
          .object({ error: z.string().max(100), error_description: z.string().max(300).optional() })
          .safeParse(await response.json().catch(() => null));
        const detail = problem.success
          ? `: ${problem.data.error}${problem.data.error_description ? ` (${problem.data.error_description})` : ''}`
          : '';
        return failed(`token endpoint returned ${response.status}${detail}`);
      }
      const body = z.object({ id_token: z.string() }).parse(await response.json());
      profile = verifyIdToken(body.id_token, config, handshake.data.nonce);
    } catch (error) {
      return failed(error instanceof Error ? error.message : String(error));
    }

    const token = await signIn(profile, request);
    setSessionCookie(reply, token);
    return reply.redirect('/');
  });
}
