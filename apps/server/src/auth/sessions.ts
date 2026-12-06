import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { sessions, users } from '../db/schema.ts';
import type { User } from './user.ts';
import type { UserRepository } from './users.ts';

export const SESSION_COOKIE = 'sid';

/** Only a hash of the token is stored, so a database leak doesn't hand out live sessions. */
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Server-side login sessions. The random token lives only in the user's httpOnly cookie. */
export class SessionRepository {
  private readonly db: Db;
  private readonly users: UserRepository;
  private readonly lifetimeMs: number;

  constructor(db: Db, users: UserRepository, lifetimeDays: number) {
    this.db = db;
    this.users = users;
    this.lifetimeMs = lifetimeDays * 24 * 60 * 60 * 1000;
  }

  get maxAgeSeconds(): number {
    return Math.floor(this.lifetimeMs / 1000);
  }

  /** Start a new session (a fresh token on every login). Returns the token for the cookie. */
  async create(userId: string, userAgent: string | undefined): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.db.insert(sessions).values({
      tokenHash: hash(token),
      userId,
      expiresAt: new Date(Date.now() + this.lifetimeMs),
      userAgent: userAgent?.slice(0, 300) ?? null,
    });
    return token;
  }

  /** The user for a session token, or null if it's unknown or expired. */
  async lookup(token: string | undefined): Promise<User | null> {
    if (!token || token.length > 100) return null;
    const [row] = await this.db
      .select({ user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, hash(token)), gt(sessions.expiresAt, new Date())));
    return row ? this.users.toUser(row.user) : null;
  }

  async destroy(token: string | undefined): Promise<void> {
    if (token) await this.db.delete(sessions).where(eq(sessions.tokenHash, hash(token)));
  }
}
