import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, lte } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { sessions, users } from '../db/schema.ts';
import type { User } from './user.ts';
import type { UserRepository } from './users.ts';

/**
 * The session cookie's name. Over https it gets the `__Host-` prefix, which makes browsers insist
 * it's Secure, host-only and for the whole site, so a subdomain can't plant or overwrite it.
 */
export const sessionCookieName = (secure: boolean) => (secure ? '__Host-sid' : 'sid');

/** Only a hash of the token is stored, so a database leak doesn't hand out live sessions. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const hash = hashToken;

/** Server-side login sessions. The random token lives only in the user's httpOnly cookie. */
export class SessionRepository {
  private readonly db: Db;
  private readonly users: UserRepository;
  private readonly lifetimeMs: number;
  private readonly destroyedListeners = new Set<(tokenHash: string) => void>();
  readonly cookieName: string;

  constructor(db: Db, users: UserRepository, lifetimeDays: number, secureCookies: boolean) {
    this.db = db;
    this.users = users;
    this.lifetimeMs = lifetimeDays * 24 * 60 * 60 * 1000;
    this.cookieName = sessionCookieName(secureCookies);
  }

  /** Be told when a session ends (sign-out or replacement), e.g. to close its sockets. */
  onDestroyed(listener: (tokenHash: string) => void): void {
    this.destroyedListeners.add(listener);
  }

  get maxAgeSeconds(): number {
    return Math.floor(this.lifetimeMs / 1000);
  }

  /**
   * Start a new session: a fresh token on every login. The browser's previous session, if any,
   * ends, so a token can't outlive a fresh sign-in. Returns the token for the cookie.
   */
  async create(
    userId: string,
    userAgent: string | undefined,
    previousToken?: string,
  ): Promise<string> {
    await this.destroy(previousToken);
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
    if (!token || token.length > 100) return;
    const tokenHash = hash(token);
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
    for (const listener of this.destroyedListeners) listener(tokenHash);
  }

  /** Delete expired sessions. Returns how many went. */
  async prune(): Promise<number> {
    const gone = await this.db
      .delete(sessions)
      .where(lte(sessions.expiresAt, new Date()))
      .returning({ tokenHash: sessions.tokenHash });
    return gone.length;
  }
}
