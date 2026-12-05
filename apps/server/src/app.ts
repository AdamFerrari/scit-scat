import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import type { HealthResponse } from '@scit-scat/protocol';
import { DEV_USER_COOKIE, registerDevLogin, userFromSignedCookie } from './auth/dev-login.ts';
import type { Config } from './config.ts';
import { attachRealtime } from './realtime/socket-server.ts';

/** Build the Fastify app (with Socket.IO attached) without listening, so tests control startup. */
export async function buildApp(config: Config): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: 'info' },
    bodyLimit: 16 * 1024,
  });

  await app.register(cookie, { secret: config.COOKIE_SECRET });

  app.get('/healthz', async (): Promise<HealthResponse> => {
    return { status: 'ok', uptimeSeconds: process.uptime() };
  });

  app.get('/api/me', async (request, reply) => {
    const user = config.devLogin
      ? userFromSignedCookie(request.cookies[DEV_USER_COOKIE], (value) =>
          request.unsignCookie(value),
        )
      : null;
    if (!user)
      return reply.code(401).send({ error: { code: 'NOT_LOGGED_IN', message: 'Not logged in' } });
    return user;
  });

  if (config.devLogin) registerDevLogin(app, config.NODE_ENV === 'production');

  attachRealtime(app, config);
  return app;
}
