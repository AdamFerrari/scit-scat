import Fastify, { type FastifyInstance } from 'fastify';
import type { HealthResponse } from '@scit-scat/protocol';
import type { Config } from './config.ts';

/** Build the Fastify app without listening, so tests can use `app.inject()`. */
export function buildApp(config: Config): FastifyInstance {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: 'info' },
  });

  app.get('/healthz', async (): Promise<HealthResponse> => {
    return { status: 'ok', uptimeSeconds: process.uptime() };
  });

  return app;
}
