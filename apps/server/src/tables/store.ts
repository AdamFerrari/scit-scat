import { and, asc, desc, eq, gte, inArray, isNull, lte, max, notInArray, sql } from 'drizzle-orm';
import type { GameEvent, GameState } from '@scit-scat/engine';
import type { ChatMessage, TableStatus } from '@scit-scat/protocol';
import type { Db } from '../db/client.ts';
import type { SavedBot } from './bots.ts';
import { chatMessages, gameEvents, games, tablePlayers, tables, users } from '../db/schema.ts';

/** How many recent messages people are sent when they join or reconnect. */
export const CHAT_HISTORY = 50;
/** Chat is deleted this long after its table ends. */
export const CHAT_DAYS = 30;

export interface Member {
  id: string;
  name: string;
}

/** Everything about a table worth saving after a change. */
export interface TableSnapshot {
  id: string;
  name: string;
  creatorId: string;
  status: TableStatus;
  memberIds: string[];
  /** The bots, if it's a single-player table. */
  bots: SavedBot[] | null;
  game: GameState | null;
  /** Events produced by this change, numbered from `firstSeq`. */
  events: GameEvent[];
  firstSeq: number;
}

/** A table reloaded at startup. */
export interface RestoredTable {
  id: string;
  name: string;
  creatorId: string;
  status: TableStatus;
  members: Member[];
  bots: SavedBot[] | null;
  game: GameState | null;
  /** For single player: the public events since the last deal, which the bots remember. */
  roundEvents: GameEvent[];
  /** When the game last changed, or the table was created. */
  updatedAt: Date;
  eventCount: number;
  /** The last CHAT_HISTORY messages, oldest first. */
  chat: ChatMessage[];
}

export interface TableStore {
  save(snapshot: TableSnapshot): Promise<void>;
  /** Tables still in the lobby or playing. */
  loadActive(): Promise<RestoredTable[]>;
  saveChat(tableId: string, from: Member, text: string): Promise<ChatMessage>;
}

/** Saves tables, their members, game snapshots and events to Postgres. */
export class PostgresTableStore implements TableStore {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  async save(s: TableSnapshot): Promise<void> {
    // Bots aren't users, so a bot's win is only recorded in the game itself.
    const winnerId = s.game?.winnerId ?? null;
    const winnerUserId = s.bots?.some((b) => b.id === winnerId) ? null : winnerId;
    const ended = s.status === 'finished' || s.status === 'cancelled';
    await this.db.transaction(async (tx) => {
      await tx
        .insert(tables)
        .values({ id: s.id, name: s.name, createdBy: s.creatorId, status: s.status, bots: s.bots })
        .onConflictDoUpdate({
          target: tables.id,
          set: {
            status: s.status,
            startedAt: s.game ? sql`coalesce(${tables.startedAt}, now())` : tables.startedAt,
            endedAt: ended ? sql`coalesce(${tables.endedAt}, now())` : tables.endedAt,
          },
        });

      // Members who have gone get a leaving time; new members get a row.
      await tx
        .update(tablePlayers)
        .set({ leftAt: new Date() })
        .where(
          and(
            eq(tablePlayers.tableId, s.id),
            isNull(tablePlayers.leftAt),
            s.memberIds.length > 0 ? notInArray(tablePlayers.userId, s.memberIds) : undefined,
          ),
        );
      if (s.memberIds.length > 0) {
        await tx
          .insert(tablePlayers)
          .values(s.memberIds.map((userId) => ({ tableId: s.id, userId })))
          .onConflictDoNothing({
            target: [tablePlayers.tableId, tablePlayers.userId],
            where: sql`${tablePlayers.leftAt} is null`,
          });
      }

      if (!s.game) return;
      const [game] = await tx
        .insert(games)
        .values({
          tableId: s.id,
          state: s.game,
          version: s.game.version,
          winnerUserId,
        })
        .onConflictDoUpdate({
          target: games.tableId,
          set: {
            state: s.game,
            version: s.game.version,
            winnerUserId,
            updatedAt: new Date(),
          },
        })
        .returning({ id: games.id });
      if (!game) throw new Error('game upsert returned nothing');
      if (s.events.length > 0) {
        await tx.insert(gameEvents).values(
          s.events.map((event, i) => ({
            gameId: game.id,
            seq: s.firstSeq + i,
            version: s.game?.version ?? 0,
            type: event.type,
            payload: event,
          })),
        );
      }
    });
  }

  async loadActive(): Promise<RestoredTable[]> {
    const rows = await this.db
      .select()
      .from(tables)
      .where(inArray(tables.status, ['lobby', 'playing']));
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);

    const memberRows = await this.db
      .select({ tableId: tablePlayers.tableId, id: users.id, name: users.displayName })
      .from(tablePlayers)
      .innerJoin(users, eq(users.id, tablePlayers.userId))
      .where(and(inArray(tablePlayers.tableId, ids), isNull(tablePlayers.leftAt)))
      .orderBy(tablePlayers.joinedAt, tablePlayers.id);
    const gameRows = await this.db.select().from(games).where(inArray(games.tableId, ids));
    const counts = gameRows.length
      ? await this.db
          .select({ gameId: gameEvents.gameId, last: max(gameEvents.seq) })
          .from(gameEvents)
          .where(
            inArray(
              gameEvents.gameId,
              gameRows.map((g) => g.id),
            ),
          )
          .groupBy(gameEvents.gameId)
      : [];

    const chats = new Map(
      await Promise.all(ids.map(async (id) => [id, await this.recentChat(id)] as const)),
    );

    const roundEvents = new Map(
      await Promise.all(
        gameRows
          .filter((g) => rows.some((r) => r.id === g.tableId && r.bots))
          .map(async (g) => [g.id, await this.roundEvents(g.id)] as const),
      ),
    );

    return rows.map((row) => {
      const game = gameRows.find((g) => g.tableId === row.id);
      const last = counts.find((c) => c.gameId === game?.id)?.last;
      return {
        id: row.id,
        name: row.name,
        creatorId: row.createdBy,
        status: row.status,
        members: memberRows
          .filter((m) => m.tableId === row.id)
          .map((m) => ({ id: m.id, name: m.name })),
        bots: row.bots,
        game: game?.state ?? null,
        roundEvents: (game && roundEvents.get(game.id)) ?? [],
        updatedAt: game?.updatedAt ?? row.createdAt,
        eventCount: last === null || last === undefined ? 0 : last + 1,
        chat: chats.get(row.id) ?? [],
      };
    });
  }

  async saveChat(tableId: string, from: Member, text: string): Promise<ChatMessage> {
    const [row] = await this.db
      .insert(chatMessages)
      .values({ tableId, userId: from.id, text })
      .returning({ id: chatMessages.id, at: chatMessages.createdAt });
    if (!row) throw new Error('chat insert returned nothing');
    return { id: row.id, fromId: from.id, name: from.name, text, at: row.at.getTime() };
  }

  /** Delete chat from tables that ended more than CHAT_DAYS ago. Returns how many messages went. */
  async pruneChat(): Promise<number> {
    const cutoff = new Date(Date.now() - CHAT_DAYS * 24 * 60 * 60 * 1000);
    const old = this.db.select({ id: tables.id }).from(tables).where(lte(tables.endedAt, cutoff));
    const gone = await this.db
      .delete(chatMessages)
      .where(inArray(chatMessages.tableId, old))
      .returning({ id: chatMessages.id });
    return gone.length;
  }

  /** A game's events from the latest deal on. */
  private async roundEvents(gameId: string): Promise<GameEvent[]> {
    const [deal] = await this.db
      .select({ seq: max(gameEvents.seq) })
      .from(gameEvents)
      .where(and(eq(gameEvents.gameId, gameId), eq(gameEvents.type, 'dealt')));
    if (deal?.seq === null || deal?.seq === undefined) return [];
    const rows = await this.db
      .select({ payload: gameEvents.payload })
      .from(gameEvents)
      .where(and(eq(gameEvents.gameId, gameId), gte(gameEvents.seq, deal.seq)))
      .orderBy(asc(gameEvents.seq));
    return rows.map((r) => r.payload);
  }

  private async recentChat(tableId: string): Promise<ChatMessage[]> {
    const rows = await this.db
      .select({
        id: chatMessages.id,
        fromId: chatMessages.userId,
        name: users.displayName,
        text: chatMessages.text,
        at: chatMessages.createdAt,
      })
      .from(chatMessages)
      .innerJoin(users, eq(users.id, chatMessages.userId))
      .where(eq(chatMessages.tableId, tableId))
      .orderBy(desc(chatMessages.id))
      .limit(CHAT_HISTORY);
    return rows.reverse().map((row) => ({ ...row, at: row.at.getTime() }));
  }
}
