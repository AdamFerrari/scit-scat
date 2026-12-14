import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DevLoginRequest } from '@scit-scat/protocol';
import type { Config } from '../config.ts';
import { allowedOrigin, loginRateLimit } from '../http/security.ts';
import { registerGoogleLogin } from './google.ts';
import type { Playing } from '../tables/table-service.ts';
import type { SessionRepository } from './sessions.ts';
import type { User } from './user.ts';
import type { UserRepository } from './users.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in user, if any (set for every request). */
    user: User | null;
  }
}

const unauthorized = (reply: FastifyReply) =>
  reply.code(401).send({ error: { code: 'NOT_LOGGED_IN', message: 'Please sign in' } });

const forbidden = (reply: FastifyReply) =>
  reply.code(403).send({ error: { code: 'FORBIDDEN', message: "You can't do that" } });

export function registerAuth(
  app: FastifyInstance,
  config: Config,
  users: UserRepository,
  sessions: SessionRepository,
  /** What each user is playing right now, for the owner's list. */
  playingOf: (userId: string) => Playing | null = () => null,
): void {
  app.decorateRequest('user', null);

  // CSRF protection for state-changing requests: SameSite=Lax cookies plus an Origin check.
  // Browsers always send Origin on cross-site requests; non-browser clients have no cookies to
  // abuse, so a missing Origin is fine.
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
      origin !== undefined &&
      !allowedOrigin(config, origin, request.headers.host)
    ) {
      return forbidden(reply);
    }
  });

  app.addHook('preHandler', async (request) => {
    if (request.url.startsWith('/api/') || request.url.startsWith('/auth/')) {
      request.user = await sessions.lookup(request.cookies[sessions.cookieName]);
    }
  });

  const setSessionCookie = (reply: FastifyReply, token: string) => {
    reply.setCookie(sessions.cookieName, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: config.secureCookies,
      maxAge: sessions.maxAgeSeconds,
    });
  };

  /** A new session for the user, replacing the one this browser had (if any). */
  const signIn = (userId: string, request: FastifyRequest) =>
    sessions.create(userId, request.headers['user-agent'], request.cookies[sessions.cookieName]);

  /** Which sign-in methods the login page should offer. */
  app.get('/api/auth/options', async () => ({
    google: config.googleLogin,
    devLogin: config.DEV_LOGIN,
  }));

  app.get('/api/me', async (request, reply) => request.user ?? unauthorized(reply));

  app.post('/auth/logout', async (request, reply) => {
    await sessions.destroy(request.cookies[sessions.cookieName]);
    reply.clearCookie(sessions.cookieName, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: config.secureCookies,
    });
    return { ok: true };
  });

  if (config.googleLogin) {
    registerGoogleLogin(
      app,
      config,
      async (profile, request) => signIn((await users.upsertGoogle(profile)).id, request),
      setSessionCookie,
    );
  }

  if (config.DEV_LOGIN) {
    app.post('/api/dev/login', { config: loginRateLimit(config) }, async (request, reply) => {
      const body = DevLoginRequest.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: body.error.issues[0]?.message ?? 'Invalid name',
          },
        });
      }
      const user = await users.upsertDev(body.data.name, body.data.admin ?? false);
      setSessionCookie(reply, await signIn(user.id, request));
      return user;
    });
  }

  // --- the owner's user management -----------------------------------------------------------

  const requireOwner = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) return unauthorized(reply);
    if (!request.user.isOwner) return forbidden(reply);
  };

  app.get('/api/admin/users', { preHandler: requireOwner }, async () =>
    (await users.list()).map((u) => ({ ...u, playing: playingOf(u.id) })),
  );

  app.put('/api/admin/users/:id/role', { preHandler: requireOwner }, async (request, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(request.params);
    const body = z
      .object({ role: z.enum(['player', 'admin']) })
      .strict()
      .safeParse(request.body);
    if (!params.success || !body.success) {
      return reply
        .code(400)
        .send({ error: { code: 'INVALID_REQUEST', message: 'Invalid request' } });
    }
    const updated = await users.setRole(params.data.id, body.data.role);
    if (!updated)
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'No such user' } });
    return updated;
  });
}
