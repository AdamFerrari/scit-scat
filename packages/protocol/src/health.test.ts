import { describe, expect, it } from 'vitest';
import { HealthResponse } from './health.ts';

describe('HealthResponse', () => {
  it('accepts a valid payload', () => {
    expect(HealthResponse.parse({ status: 'ok', uptimeSeconds: 1.5 })).toEqual({
      status: 'ok',
      uptimeSeconds: 1.5,
    });
  });

  it('rejects an invalid payload', () => {
    expect(HealthResponse.safeParse({ status: 'down', uptimeSeconds: -1 }).success).toBe(false);
  });
});
