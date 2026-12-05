import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { DevLoginRequest } from '@scit-scat/protocol';
import type { User } from './user.ts';

// Temporary, development-only login: pick a display name, get a signed cookie. Replaced by Google
// sign-in in Phase 4. Never registered in production (see Config.devLogin).

export const DEV_USER_COOKIE = 'dev_user';

type Unsign = (value: string) => { valid: boolean; value: string | null };

/** Read the user from a signed cookie value. Returns null if it's missing, forged, or malformed. */
export function userFromSignedCookie(signed: string | undefined, unsign: Unsign): User | null {
  if (!signed) return null;
  const { valid, value } = unsign(signed);
  if (!valid || !value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      parsed &&
      typeof parsed === 'object' &&
      'id' in parsed &&
      'name' in parsed &&
      typeof parsed.id === 'string' &&
      typeof parsed.name === 'string'
    ) {
      return { id: parsed.id, name: parsed.name };
    }
  } catch {
    // fall through
  }
  return null;
}

export function registerDevLogin(app: FastifyInstance, secure: boolean): void {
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
    const user: User = { id: randomUUID(), name: body.data.name };
    reply.setCookie(DEV_USER_COOKIE, JSON.stringify(user), {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure,
      signed: true,
      maxAge: 60 * 60 * 24 * 7,
    });
    return user;
  });

  app.post('/api/dev/logout', async (_request, reply) => {
    reply.clearCookie(DEV_USER_COOKIE, { path: '/' });
    return { ok: true };
  });
}
