import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DevLoginRequest } from '@scit-scat/protocol';
import type { Config } from '../config.ts';
import { registerGoogleLogin } from './google.ts';
import { SESSION_COOKIE, type SessionRepository } from './sessions.ts';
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

/** A browser only sends a cross-site Origin when another site made the request: refuse it. */
function sameOrigin(request: FastifyRequest): boolean {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === request.headers.host;
  } catch {
    return false;
  }
}

export function registerAuth(
  app: FastifyInstance,
  config: Config,
  users: UserRepository,
  sessions: SessionRepository,
): void {
  app.decorateRequest('user', null);

  // CSRF protection for state-changing requests: SameSite=Lax cookies plus an Origin check.
  app.addHook('onRequest', async (request, reply) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !sameOrigin(request)) {
      return forbidden(reply);
    }
  });

  app.addHook('preHandler', async (request) => {
    if (request.url.startsWith('/api/') || request.url.startsWith('/auth/')) {
      request.user = await sessions.lookup(request.cookies[SESSION_COOKIE]);
    }
  });

  const setSessionCookie = (reply: FastifyReply, token: string) => {
    reply.setCookie(SESSION_COOKIE, token, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: config.secureCookies,
      maxAge: sessions.maxAgeSeconds,
    });
  };

  const signIn = async (
    userId: string,
    request: FastifyRequest | { headers: Record<string, unknown> },
  ) =>
    sessions.create(
      userId,
      typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : undefined,
    );

  /** Which sign-in methods the login page should offer. */
  app.get('/api/auth/options', async () => ({
    google: config.googleLogin,
    devLogin: config.DEV_LOGIN,
  }));

  app.get('/api/me', async (request, reply) => request.user ?? unauthorized(reply));

  app.post('/auth/logout', async (request, reply) => {
    await sessions.destroy(request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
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
    app.post('/api/dev/login', async (request, reply) => {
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

  app.get('/api/admin/users', { preHandler: requireOwner }, async () => users.list());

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
