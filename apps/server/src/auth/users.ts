import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { games, tables, users } from '../db/schema.ts';
import type { Role, User } from './user.ts';

type UserRow = typeof users.$inferSelect;

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string;
  avatarUrl: string | null;
}

export interface UserListing extends User {
  createdAt: string;
  lastLoginAt: string;
  /** When the last game they played in finished (not cancelled), or null if none has. */
  lastGameAt: string | null;
}

/** Reads and writes user accounts. */
export class UserRepository {
  private readonly db: Db;
  private readonly ownerEmail: string;

  constructor(db: Db, ownerEmail: string) {
    this.db = db;
    this.ownerEmail = ownerEmail;
  }

  toUser(row: UserRow): User {
    const isOwner = this.ownerEmail !== '' && row.email.toLowerCase() === this.ownerEmail;
    return {
      id: row.id,
      name: row.displayName,
      email: row.email,
      role: row.role,
      isOwner,
      isAdmin: isOwner || row.role === 'admin',
    };
  }

  async byId(id: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id));
    return row ? this.toUser(row) : null;
  }

  /** Create or refresh the account for a Google sign-in. New accounts start as players. */
  async upsertGoogle(profile: GoogleProfile): Promise<User> {
    const [row] = await this.db
      .insert(users)
      .values({
        googleSub: profile.sub,
        email: profile.email,
        displayName: profile.name,
        avatarUrl: profile.avatarUrl,
      })
      .onConflictDoUpdate({
        target: users.googleSub,
        set: {
          email: profile.email,
          displayName: profile.name,
          avatarUrl: profile.avatarUrl,
          lastLoginAt: new Date(),
        },
      })
      .returning();
    if (!row) throw new Error('user upsert returned nothing');
    return this.toUser(row);
  }

  /**
   * Development login: one account per name (so logging in again as "Ann" gets the same user).
   * The role is set from the login form each time.
   */
  async upsertDev(name: string, admin: boolean): Promise<User> {
    const key = name.toLowerCase();
    const slug = key.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'player';
    const role: Role = admin ? 'admin' : 'player';
    const [row] = await this.db
      .insert(users)
      .values({
        googleSub: `dev:${key}`,
        email: `${slug}.${Buffer.from(key).toString('hex').slice(0, 12)}@dev.invalid`,
        displayName: name,
        role,
      })
      .onConflictDoUpdate({
        target: users.googleSub,
        set: { displayName: name, role, lastLoginAt: new Date() },
      })
      .returning();
    if (!row) throw new Error('user upsert returned nothing');
    return this.toUser(row);
  }

  async list(): Promise<UserListing[]> {
    const rows = await this.db.select().from(users).orderBy(asc(users.displayName));
    // Everyone who was dealt into a game is in its players, including those who were knocked out
    // or resigned; bots are too, but match no user.
    const finished = await this.db
      .select({
        userId: sql<string>`player->>'id'`,
        at: sql<string>`max(${tables.endedAt})::text`,
      })
      .from(tables)
      .innerJoin(games, eq(games.tableId, tables.id))
      .innerJoin(sql`jsonb_array_elements(${games.state}->'players') as player`, sql`true`)
      .where(eq(tables.status, 'finished'))
      .groupBy(sql`player->>'id'`);
    const lastGame = new Map(finished.map((f) => [f.userId, f.at]));
    return rows.map((row) => {
      const at = lastGame.get(row.id);
      return {
        ...this.toUser(row),
        createdAt: row.createdAt.toISOString(),
        lastLoginAt: row.lastLoginAt.toISOString(),
        lastGameAt: at ? new Date(at).toISOString() : null,
      };
    });
  }

  async setRole(id: string, role: Role): Promise<User | null> {
    const [row] = await this.db.update(users).set({ role }).where(eq(users.id, id)).returning();
    return row ? this.toUser(row) : null;
  }
}
