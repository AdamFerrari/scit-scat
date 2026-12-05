import { randomUUID } from 'node:crypto';
import {
  type Action,
  apply,
  createGame,
  type GameEvent,
  type GameState,
  MAX_PLAYERS,
  MIN_PLAYERS,
  type Rng,
  viewFor,
} from '@scit-scat/engine';
import type {
  AppErrorCode,
  DepartureReason,
  ErrorCode,
  GameMove,
  TableState,
  TableStatus,
} from '@scit-scat/protocol';
import type { User } from '../auth/user.ts';

export class AppError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function fail(code: AppErrorCode, message: string): never {
  throw new AppError(code, message);
}

export interface Table {
  id: string;
  name: string;
  creatorId: string;
  status: TableStatus;
  /** Users at the table, in join order. During play this includes spectators who are out. */
  members: Map<string, User>;
  game: GameState | null;
  autoDeal: { at: number; timer: NodeJS.Timeout } | null;
}

export interface TableChange {
  table: Table;
  /** Public game events produced by this change, in order. */
  events: GameEvent[];
  /** Users who are no longer at the table and should be told so. */
  departed: { userId: string; reason: DepartureReason }[];
}

export interface TableServiceOptions {
  autoDealMs: number;
  rng: Rng;
  isConnected: (userId: string) => boolean;
  /** Called after every change to a table, so the realtime layer can push updates. */
  onChange: (change: TableChange) => void;
  /** Reports unexpected errors from timers, which have no caller to throw to. */
  onError: (error: unknown) => void;
}

const isActive = (status: TableStatus) => status === 'lobby' || status === 'playing';
const nameKey = (name: string) => name.toLocaleLowerCase('en');

/**
 * All table and lobby logic, kept free of sockets so it can be tested directly. Every method is
 * synchronous, so each request runs to completion before the next starts (Node is
 * single-threaded): actions on a table are naturally handled one at a time. When persistence makes
 * these calls async (Phase 4), a per-table queue must be added in front of them.
 */
export class TableService {
  private readonly tables = new Map<string, Table>();
  /** Lower-cased name → table id, for tables in the lobby or playing (decision 17). */
  private readonly activeNames = new Map<string, string>();
  /** User id → the table they're at. */
  private readonly userTables = new Map<string, string>();
  private readonly options: TableServiceOptions;

  constructor(options: TableServiceOptions) {
    this.options = options;
  }

  tableOf(userId: string): Table | null {
    const tableId = this.userTables.get(userId);
    return (tableId && this.tables.get(tableId)) || null;
  }

  stateFor(table: Table, userId: string): TableState {
    return {
      id: table.id,
      name: table.name,
      status: table.status,
      creatorId: table.creatorId,
      youAreCreator: table.creatorId === userId,
      members: [...table.members.values()].map((u) => ({
        id: u.id,
        name: u.name,
        connected: this.options.isConnected(u.id),
      })),
      game: table.game ? viewFor(table.game, userId) : null,
      autoDealAt: table.autoDeal?.at ?? null,
      serverNow: Date.now(),
    };
  }

  /** Re-send a table's state, e.g. because a member connected or disconnected. */
  touch(userId: string): void {
    const table = this.tableOf(userId);
    if (table) this.options.onChange({ table, events: [], departed: [] });
  }

  // --- lobby --------------------------------------------------------------------------------

  /** Create a table and seat its creator (decision 15). */
  create(user: User, name: string): Table {
    this.leaveFinishedTable(user);
    if (this.tableOf(user.id)) fail('ALREADY_AT_TABLE', 'Leave your current table first');
    if (this.activeNames.has(nameKey(name))) {
      fail('TABLE_NAME_TAKEN', `There is already a table called "${name}"`);
    }

    const table: Table = {
      id: randomUUID(),
      name,
      creatorId: user.id,
      status: 'lobby',
      members: new Map([[user.id, user]]),
      game: null,
      autoDeal: null,
    };
    this.tables.set(table.id, table);
    this.activeNames.set(nameKey(name), table.id);
    this.userTables.set(user.id, table.id);
    this.changed(table);
    return table;
  }

  join(user: User, name: string): Table {
    const tableId = this.activeNames.get(nameKey(name));
    const table = tableId ? this.tables.get(tableId) : undefined;
    if (table && table.members.has(user.id)) return table; // already here: nothing to do

    this.leaveFinishedTable(user);
    if (this.tableOf(user.id)) fail('ALREADY_AT_TABLE', 'Leave your current table first');
    if (!table) fail('TABLE_NOT_FOUND', `No table called "${name}"`);
    if (table.status !== 'lobby') fail('TABLE_STARTED', 'That game has already started');
    if (table.members.size >= MAX_PLAYERS) fail('TABLE_FULL', 'That table is full');

    table.members.set(user.id, user);
    this.userTables.set(user.id, table.id);
    this.changed(table);
    return table;
  }

  /**
   * Leave the table. In the lobby you're simply removed (decision 18); if you created the table,
   * it's cancelled. During play you resign first, then leave.
   */
  leave(user: User): void {
    const table = this.requireTable(user);
    if (table.status === 'lobby' && table.creatorId === user.id) {
      this.closeLobby(table);
    } else if (table.status === 'playing' && this.isActivePlayer(table, user.id)) {
      const events = this.applyGame(table, {
        type: 'removePlayer',
        playerId: user.id,
        reason: 'resigned',
      });
      this.detach(table, user.id);
      this.changed(table, events, [{ userId: user.id, reason: 'left' }]);
      return;
    }
    this.detach(table, user.id);
    this.changed(table, [], [{ userId: user.id, reason: 'left' }]);
  }

  /** Resign from the game but stay at the table as a spectator. */
  resign(user: User): void {
    const table = this.requirePlaying(user);
    if (!this.isActivePlayer(table, user.id)) fail('NOT_A_PLAYER', "You're not playing");
    const events = this.applyGame(table, {
      type: 'removePlayer',
      playerId: user.id,
      reason: 'resigned',
    });
    this.changed(table, events);
  }

  start(user: User): void {
    const table = this.requireCreator(user);
    if (table.status !== 'lobby') fail('TABLE_STARTED', 'The game has already started');
    if (table.members.size < MIN_PLAYERS) {
      fail('NOT_ENOUGH_PLAYERS', `You need at least ${MIN_PLAYERS} players to start`);
    }
    const { state, events } = createGame([...table.members.values()], this.options.rng);
    table.game = state;
    table.status = 'playing';
    this.syncAutoDeal(table);
    this.changed(table, events);
  }

  /** Cancel the table (decision 7). Members stay to see that it was cancelled. */
  cancel(user: User): void {
    const table = this.requireCreator(user);
    if (table.status === 'lobby') {
      this.closeLobby(table);
      this.changed(table);
    } else if (table.status === 'playing') {
      this.changed(table, this.applyGame(table, { type: 'cancel' }));
    } else {
      fail('TABLE_CLOSED', 'That game is already over');
    }
  }

  /** The creator removes someone from the table, and from the game if they're playing. */
  kick(user: User, targetId: string): void {
    const table = this.requireCreator(user);
    if (targetId === user.id) fail('CANNOT_KICK_SELF', "You can't remove yourself");
    if (!table.members.has(targetId)) fail('NOT_A_PLAYER', "That player isn't at this table");

    const events =
      table.status === 'playing' && this.isActivePlayer(table, targetId)
        ? this.applyGame(table, { type: 'removePlayer', playerId: targetId, reason: 'kicked' })
        : [];
    this.detach(table, targetId);
    this.changed(table, events, [{ userId: targetId, reason: 'kicked' }]);
  }

  // --- game ---------------------------------------------------------------------------------

  /** Make a move. Rejected with STALE_STATE if the client hadn't seen the latest version. */
  move(user: User, version: number, move: GameMove): number {
    const table = this.requirePlaying(user);
    const game = table.game as GameState;
    if (version !== game.version) {
      fail('STALE_STATE', 'The game has moved on; please try again');
    }
    const action: Action =
      move.type === 'discard'
        ? { type: 'discard', playerId: user.id, card: move.card }
        : { type: move.type, playerId: user.id };
    const events = this.applyGame(table, action);
    this.changed(table, events);
    return (table.game as GameState).version;
  }

  /** Stop all timers (server shutdown). */
  close(): void {
    for (const table of this.tables.values()) this.clearAutoDeal(table);
  }

  // --- internals ----------------------------------------------------------------------------

  private requireTable(user: User): Table {
    return this.tableOf(user.id) ?? fail('NOT_AT_TABLE', "You're not at a table");
  }

  private requirePlaying(user: User): Table {
    const table = this.requireTable(user);
    if (table.status !== 'playing' || !table.game) {
      fail('GAME_NOT_STARTED', 'No game is in progress');
    }
    return table;
  }

  private requireCreator(user: User): Table {
    const table = this.requireTable(user);
    if (table.creatorId !== user.id) fail('NOT_CREATOR', 'Only the table creator can do that');
    return table;
  }

  private isActivePlayer(table: Table, userId: string): boolean {
    return table.game?.players.some((p) => p.id === userId && p.status === 'active') ?? false;
  }

  /** Apply an engine action, translate rule errors, and update the table's status and timers. */
  private applyGame(table: Table, action: Action): GameEvent[] {
    if (!table.game) fail('GAME_NOT_STARTED', 'No game is in progress');
    const result = apply(table.game, action, this.options.rng);
    if (!result.ok) throw new AppError(result.error.code, result.error.message);
    table.game = result.state;
    if (result.state.phase === 'gameOver') {
      table.status = result.state.cancelled ? 'cancelled' : 'finished';
      this.activeNames.delete(nameKey(table.name));
    }
    this.syncAutoDeal(table);
    return result.events;
  }

  /** Decision 13: while waiting for the dealer, deal automatically after `autoDealMs`. */
  private syncAutoDeal(table: Table): void {
    const waiting = table.status === 'playing' && table.game?.phase === 'awaitingDeal';
    if (!waiting) {
      this.clearAutoDeal(table);
      return;
    }
    if (table.autoDeal) return;
    const timer = setTimeout(() => {
      table.autoDeal = null;
      const game = table.game;
      const dealer = game?.players[game.dealerSeat];
      if (table.status !== 'playing' || game?.phase !== 'awaitingDeal' || !dealer) return;
      try {
        const events = this.applyGame(table, { type: 'deal', playerId: dealer.id });
        this.changed(table, events);
      } catch (error) {
        this.options.onError(error);
      }
    }, this.options.autoDealMs);
    timer.unref();
    table.autoDeal = { at: Date.now() + this.options.autoDealMs, timer };
  }

  private clearAutoDeal(table: Table): void {
    if (table.autoDeal) clearTimeout(table.autoDeal.timer);
    table.autoDeal = null;
  }

  /** Cancel a table that hasn't started. Its name becomes free again. */
  private closeLobby(table: Table): void {
    table.status = 'cancelled';
    this.activeNames.delete(nameKey(table.name));
  }

  private detach(table: Table, userId: string): void {
    table.members.delete(userId);
    this.userTables.delete(userId);
    if (table.members.size === 0 && !isActive(table.status)) {
      this.clearAutoDeal(table);
      this.tables.delete(table.id);
    }
  }

  /** Joining or creating a table quietly takes you away from one that has finished. */
  private leaveFinishedTable(user: User): void {
    const table = this.tableOf(user.id);
    if (table && !isActive(table.status)) {
      this.detach(table, user.id);
      this.changed(table, [], [{ userId: user.id, reason: 'left' }]);
    }
  }

  private changed(
    table: Table,
    events: GameEvent[] = [],
    departed: TableChange['departed'] = [],
  ): void {
    this.options.onChange({ table, events, departed });
  }
}
