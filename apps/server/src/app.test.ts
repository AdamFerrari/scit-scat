import { afterAll, describe, expect, it } from 'vitest';
import { HealthResponse } from '@scit-scat/protocol';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';

describe('server app', () => {
  const app = buildApp(loadConfig({ NODE_ENV: 'test' }));
  afterAll(() => app.close());

  it('GET /healthz returns a valid health response', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(HealthResponse.safeParse(res.json()).success).toBe(true);
  });

  it('returns 404 for unknown routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
  });
});

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig({})).toEqual({ NODE_ENV: 'development', HOST: '127.0.0.1', PORT: 3000 });
  });

  it('rejects an invalid port', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/Invalid environment configuration/);
  });
});
