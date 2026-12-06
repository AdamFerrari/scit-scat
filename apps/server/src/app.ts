import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance } from 'fastify';
import type { HealthResponse } from '@scit-scat/protocol';
import { registerAuth } from './auth/routes.ts';
import { SessionRepository } from './auth/sessions.ts';
import { UserRepository } from './auth/users.ts';
import type { Config } from './config.ts';
import { connectDatabase } from './db/client.ts';
import { attachRealtime } from './realtime/socket-server.ts';
import { PostgresTableStore } from './tables/store.ts';

/**
 * Build the app: Fastify, the database, sign-in, and Socket.IO, with any tables that were in
 * progress when the server last stopped restored. Doesn't listen, so tests control startup.
 */
export async function buildApp(config: Config): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: 'info' },
    bodyLimit: 16 * 1024,
  });

  const database = connectDatabase(config.DATABASE_URL);
  app.addHook('onClose', async () => database.close());

  await app.register(cookie, { secret: config.COOKIE_SECRET });

  app.get('/healthz', async (): Promise<HealthResponse> => {
    return { status: 'ok', uptimeSeconds: process.uptime() };
  });

  const users = new UserRepository(database.db, config.OWNER_EMAIL);
  const sessions = new SessionRepository(database.db, users, config.SESSION_DAYS);
  registerAuth(app, config, users, sessions);

  const store = new PostgresTableStore(database.db);
  const { tables } = attachRealtime(app, config, { sessions, users, store });
  const saved = await store.loadActive();
  tables.restore(saved);
  if (saved.length > 0) app.log.info({ count: saved.length }, 'restored tables in progress');

  return app;
}
