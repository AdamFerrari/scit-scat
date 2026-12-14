import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Writable } from 'node:stream';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { cryptoRng, type Rng } from '@scit-scat/engine';
import { ClientErrorReport, type HealthResponse, type ReadyResponse } from '@scit-scat/protocol';
import { registerAuth } from './auth/routes.ts';
import { SessionRepository } from './auth/sessions.ts';
import { UserRepository } from './auth/users.ts';
import type { Config } from './config.ts';
import { connectDatabase } from './db/client.ts';
import { clientIp, registerSecurity } from './http/security.ts';
import { errorForLog } from './log.ts';
import { attachRealtime } from './realtime/socket-server.ts';
import { PostgresTableStore } from './tables/store.ts';
import type { TableService } from './tables/table-service.ts';

export interface BuildOptions {
  /** Send logs here instead of stdout (tests use this to inspect them). */
  logStream?: Writable;
  /** Shuffle with this instead of the cryptographic RNG (tests, so hands are repeatable). */
  rng?: Rng;
}

const HOUR = 60 * 60 * 1000;

/** What a request looks like in the logs: never its query string (OAuth codes live there). */
const requestForLog = (config: Config) => (request: FastifyRequest) => ({
  method: request.method,
  path: request.url.split('?')[0],
  ip: clientIp(config, request.raw),
});

/**
 * Build the app: Fastify, the database, sign-in, and Socket.IO, with any tables that were in
 * progress when the server last stopped restored. Doesn't listen, so tests control startup.
 */
export async function buildApp(
  config: Config,
  options: BuildOptions = {},
): Promise<FastifyInstance> {
  const quiet = config.NODE_ENV === 'test' && !options.logStream;
  const app = Fastify({
    logger: quiet
      ? false
      : {
          level: config.LOG_LEVEL,
          ...(options.logStream ? { stream: options.logStream } : {}),
          serializers: { req: requestForLog(config), err: errorForLog },
          // Belt and braces: nothing logs these today, and nothing should start to.
          redact: {
            paths: [
              'req.headers.cookie',
              'req.headers.authorization',
              'res.headers["set-cookie"]',
              '*.cookie',
              '*.token',
              '*.password',
            ],
            censor: '[redacted]',
          },
        },
    // A client can't choose its own request id (it would be trusted in the logs).
    requestIdHeader: false,
    // Trust exactly TRUST_PROXY hops of X-Forwarded-For (the same rule as `trustProxy: n`).
    trustProxy: config.TRUST_PROXY > 0 ? (_address, hop) => hop < config.TRUST_PROXY : false,
    bodyLimit: 16 * 1024,
  });

  const database = connectDatabase(config.DATABASE_URL);
  let stopping = false;
  app.addHook('preClose', async () => {
    stopping = true;
  });
  app.addHook('onClose', async () => database.close());

  await registerSecurity(app, config);
  await app.register(cookie, { secret: config.COOKIE_SECRET });

  // Liveness: the process is up. Readiness: it can serve players right now.
  app.get('/healthz', async (): Promise<HealthResponse> => {
    return { status: 'ok', uptimeSeconds: process.uptime() };
  });
  app.get('/readyz', async (_request, reply): Promise<ReadyResponse> => {
    const databaseOk = await Promise.race([
      database.ping().then(
        () => true,
        () => false,
      ),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 2000).unref()),
    ]);
    const ready = databaseOk && !stopping;
    reply.code(ready ? 200 : 503);
    return { status: ready ? 'ready' : 'unavailable', database: databaseOk, stopping };
  });

  const users = new UserRepository(database.db, config.OWNER_EMAIL);
  const sessions = new SessionRepository(
    database.db,
    users,
    config.SESSION_DAYS,
    config.secureCookies,
  );
  // The tables are set up below, after sign-in, which the sockets depend on.
  let tableService: TableService | null = null;
  registerAuth(app, config, users, sessions, (id) => tableService?.playingOf(id) ?? null);

  // Errors on players' devices would otherwise go unseen.
  app.post(
    '/api/client-errors',
    { config: { rateLimit: { max: 10, timeWindow: 60_000 } } },
    async (request, reply) => {
      const report = ClientErrorReport.safeParse(request.body);
      if (!report.success) return reply.code(400).send();
      request.log.warn({ clientError: report.data, userId: request.user?.id }, 'client error');
      return reply.code(204).send();
    },
  );

  const store = new PostgresTableStore(database.db);

  const { tables } = attachRealtime(app, config, {
    sessions,
    users,
    store,
    rng: options.rng ?? cryptoRng(),
  });
  const saved = await store.loadActive();
  tableService = tables;
  tables.restore(saved);
  if (saved.length > 0) app.log.info({ count: saved.length }, 'restored tables in progress');

  // Housekeeping, at startup and every hour: expired sessions, chat from long-finished
  // tables, and single-player games that were never finished.
  const prune = async () => {
    try {
      const sessionCount = await sessions.prune();
      const chatCount = await store.pruneChat();
      const soloCount = await tables.cancelForgotten();
      if (sessionCount + chatCount + soloCount > 0) {
        app.log.info(
          { sessions: sessionCount, chatMessages: chatCount, soloGames: soloCount },
          'pruned old records',
        );
      }
    } catch (err) {
      app.log.error({ err }, 'pruning old records failed');
    }
  };
  const pruner = setInterval(() => void prune(), HOUR);
  pruner.unref();
  app.addHook('onClose', async () => clearInterval(pruner));
  void prune();

  const webApp = config.WEB_DIST !== '';
  if (webApp) await serveWebApp(app, config.WEB_DIST);

  // Our own 404, since Fastify's default logs the full URL, query string and all. With the web
  // app, other page paths get the app (it has no router, but a bookmark shouldn't 404).
  app.setNotFoundHandler((request, reply) => {
    const isApi = /^\/(api|auth|socket\.io)(\/|$)/.test(request.url);
    if (
      webApp &&
      request.method === 'GET' &&
      !isApi &&
      request.headers.accept?.includes('text/html')
    ) {
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    }
    const path = request.url.split('?')[0];
    return reply
      .code(404)
      .send({ error: { code: 'NOT_FOUND', message: `${request.method} ${path} not found` } });
  });

  return app;
}

/**
 * Serve the built web app. Hashed assets are cached for a year; index.html is always revalidated,
 * so a deploy reaches everyone on their next load.
 */
async function serveWebApp(app: FastifyInstance, root: string): Promise<void> {
  if (!existsSync(join(root, 'index.html'))) {
    throw new Error(`No web app at ${root}: run "pnpm build" first, or set WEB_DIST`);
  }
  await app.register(fastifyStatic, {
    root,
    wildcard: false,
    setHeaders: (res, path) => {
      res.header(
        'cache-control',
        path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    },
  });
}
