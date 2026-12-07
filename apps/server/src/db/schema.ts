import { sql } from 'drizzle-orm';
import {
  bigserial,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { GameEvent, GameState } from '@scit-scat/engine';
import type { SavedBot } from '../tables/bots.ts';

// See docs/plan.md §3.3. Generate a migration after changing this file: `pnpm db:generate`.

export const userRole = pgEnum('user_role', ['player', 'admin']);
export const tableStatus = pgEnum('table_status', ['lobby', 'playing', 'finished', 'cancelled']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Google's stable account id ("sub"), or "dev:<name>" for development logins. */
  googleSub: text('google_sub').notNull().unique(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  avatarUrl: text('avatar_url'),
  role: userRole('role').notNull().default('player'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable(
  'sessions',
  {
    /** SHA-256 of the session token. The token itself only ever lives in the user's cookie. */
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_user_id_idx').on(t.userId)],
);

export const tables = pgTable(
  'tables',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    status: tableStatus('status').notNull(),
    /** The automated opponents, for a single-player game. Null for tables people can join. */
    bots: jsonb('bots').$type<SavedBot[]>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => [
    // Names are unique, ignoring case, among tables still in the lobby or playing (decision 17).
    // Single-player tables can't be joined, so two people with the same name can each have one.
    uniqueIndex('tables_active_name_idx')
      .on(sql`lower(${t.name})`)
      .where(sql`${t.status} in ('lobby', 'playing') and ${t.bots} is null`),
  ],
);

export const tablePlayers = pgTable(
  'table_players',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    tableId: uuid('table_id')
      .notNull()
      .references(() => tables.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    /** Null while the user is still at the table. */
    leftAt: timestamp('left_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('table_players_current_idx')
      .on(t.tableId, t.userId)
      .where(sql`${t.leftAt} is null`),
    index('table_players_user_idx').on(t.userId),
  ],
);

export const games = pgTable('games', {
  id: uuid('id').primaryKey().defaultRandom(),
  tableId: uuid('table_id')
    .notNull()
    .unique()
    .references(() => tables.id, { onDelete: 'cascade' }),
  /** The full engine state, including hidden cards. Never sent to clients as-is. */
  state: jsonb('state').$type<GameState>().notNull(),
  version: integer('version').notNull(),
  winnerUserId: uuid('winner_user_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const gameEvents = pgTable(
  'game_events',
  {
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    /** The game version after the action that produced this event. */
    version: integer('version').notNull(),
    type: text('type').notNull(),
    /** Public information only (events are broadcast to everyone). */
    payload: jsonb('payload').$type<GameEvent>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.seq] })],
);

/** Table chat. Deleted 30 days after the table ends (wave 2 plan, Q5). Never logged. */
export const chatMessages = pgTable(
  'chat_messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    tableId: uuid('table_id')
      .notNull()
      .references(() => tables.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('chat_messages_table_idx').on(t.tableId, t.id)],
);
