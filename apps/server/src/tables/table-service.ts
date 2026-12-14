import { randomUUID } from 'node:crypto';
import {
  type Action,
  apply,
  chooseMove,
  createGame,
  type GameEvent,
  type GameState,
  MAX_PLAYERS,
  MEMORY,
  MIN_PLAYERS,
  type Rng,
  viewFor,
} from '@scit-scat/engine';
import type {
  AppErrorCode,
  ChatMessage,
  DepartureReason,
  ErrorCode,
  GameMove,
  TableState,
  TableStatus,
} from '@scit-scat/protocol';
import { type Bot, createBots } from './bots.ts';
import { CHAT_HISTORY, type Member, type RestoredTable, type TableStore } from './store.ts';

/** Who is asking. (The signed-in user, from the session.) */
export interface Actor extends Member {
  isAdmin: boolean;
}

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

/** What a single-player table has that others don't. The one member is its creator. */
export interface Solo {
  bots: Map<string, Bot>;
  /** Public events since the last deal. With its own view, this is all a bot gets to see. */
  events: GameEvent[];
  /** The bot whose turn it is, "thinking". */
  timer: NodeJS.Timeout | null;
  /** When the game last changed (epoch ms). */
  changedAt: number;
}

export interface Table {
  id: string;
  name: string;
  creatorId: string;
  status: TableStatus;
  /** Users at the table, in join order. During play this includes spectators who are out. */
  members: Map<string, Member>;
  game: GameState | null;
  /** Null for tables that people join. */
  solo: Solo | null;
  /** The automatic deal, and the round it's for. */
  autoDeal: { at: number; timer: NodeJS.Timeout; round: number } | null;
  /** Number of game events saved so far (the next event's sequence number). */
  eventCount: number;
  /** The last few chat messages, oldest first, for people who join or reconnect. */
  chat: ChatMessage[];
  /** Saves and broadcasts for this table, run strictly in order. */
  queue: Promise<void>;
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
  /** In single player: how long a bot's turn takes on average, and how long before it deals. */
  botTurnMs: number;
  botDealMs: number;
  rng: Rng;
  store: TableStore;
  isConnected: (userId: string) => boolean;
  /** Called after every change to a table (once it's saved), so the realtime layer can push updates. */
  onChange: (change: TableChange) => void;
  /** Called with each chat message, once it's saved. */
  onChat: (table: Table, message: ChatMessage) => void;
  /** Reports unexpected errors from saving and timers, which have no caller to throw to. */
  onError: (error: unknown) => void;
}

/** Single-player games are cancelled once they've been left alone for this long. */
const SOLO_DAYS = 7;

/** A user's game in progress, as the owner sees it. */
export interface Playing {
  singlePlayer: boolean;
  tableName: string;
}

const isActive = (status: TableStatus) => status === 'lobby' || status === 'playing';
const nameKey = (name: string) => name.toLocaleLowerCase('en');

/**
 * All table and lobby logic, kept free of sockets so it can be tested directly.
 *
 * Each request is decided synchronously against the in-memory tables, so requests are handled one
 * at a time (Node is single-threaded) and can never interleave. The slow part, saving the change to
 * the database and then telling everyone, goes on the table's queue, which runs strictly in order.
 * Each method's promise settles once its change has been saved and broadcast.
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

  /** What a user is playing right now, for the owner's Users page: null if nothing. */
  playingOf(userId: string): Playing | null {
    const table = this.tableOf(userId);
    if (!table || table.status !== 'playing' || !this.isActivePlayer(table, userId)) return null;
    return { singlePlayer: table.solo !== null, tableName: table.name };
  }

  stateFor(table: Table, userId: string): TableState {
    return {
      id: table.id,
      name: table.name,
      status: table.status,
      creatorId: table.creatorId,
      youAreCreator: table.creatorId === userId,
      singlePlayer: table.solo !== null,
      members: [
        ...[...table.members.values()].map((u) => ({
          id: u.id,
          name: u.name,
          connected: this.options.isConnected(u.id),
          bot: false,
        })),
        // Only their names: never their personalities.
        ...[...(table.solo?.bots.values() ?? [])].map((b) => ({
          id: b.id,
          name: b.name,
          connected: true,
          bot: true,
        })),
      ],
      game: table.game ? viewFor(table.game, userId) : null,
      autoDealAt: table.autoDeal?.at ?? null,
      serverNow: Date.now(),
    };
  }

  /** Re-send a table's state, e.g. because a member connected or disconnected. */
  async touch(userId: string): Promise<void> {
    const table = this.tableOf(userId);
    if (table) {
      if (table.solo) this.syncTimers(table); // the game pauses while its player is away
      await this.enqueue(table, async () =>
        this.options.onChange({ table, events: [], departed: [] }),
      );
    }
  }

  /** Bring back the tables that were in the lobby or playing when the server last stopped. */
  restore(saved: RestoredTable[]): void {
    for (const r of saved) {
      const table: Table = {
        id: r.id,
        name: r.name,
        creatorId: r.creatorId,
        status: r.status,
        members: new Map(r.members.map((m) => [m.id, m])),
        game: r.game,
        solo: r.bots && {
          bots: new Map(
            r.bots.map((b) => {
              const name = r.game?.players.find((p) => p.id === b.id)?.name ?? 'Bot';
              // Bots saved before they had memory limits and made mistakes: the longest and none.
              const { memory = MEMORY.most, carelessness = 0 } = b;
              return [b.id, { ...b, memory, carelessness, name }];
            }),
          ),
          events: r.roundEvents,
          timer: null,
          changedAt: r.updatedAt.getTime(),
        },
        autoDeal: null,
        eventCount: r.eventCount,
        chat: r.chat,
        queue: Promise.resolve(),
      };
      this.tables.set(table.id, table);
      if (!table.solo) this.activeNames.set(nameKey(table.name), table.id);
      for (const id of table.members.keys()) this.userTables.set(id, table.id);
      this.syncTimers(table); // a fresh auto-deal deadline if waiting for the dealer
    }
  }

  // --- lobby --------------------------------------------------------------------------------

  /** Create a table and seat its creator (decision 15). Only admins can create tables. */
  async create(user: Actor, name: string): Promise<void> {
    if (!user.isAdmin) fail('NOT_ADMIN', 'Only admins can create tables');
    const left = this.leaveFinishedTable(user);
    if (this.tableOf(user.id)) fail('ALREADY_AT_TABLE', 'Leave your current table first');
    if (this.activeNames.has(nameKey(name))) {
      fail('TABLE_NAME_TAKEN', `There is already a table called "${name}"`);
    }

    const table: Table = {
      id: randomUUID(),
      name,
      creatorId: user.id,
      status: 'lobby',
      members: new Map([[user.id, { id: user.id, name: user.name }]]),
      game: null,
      solo: null,
      autoDeal: null,
      eventCount: 0,
      chat: [],
      queue: Promise.resolve(),
    };
    this.tables.set(table.id, table);
    this.activeNames.set(nameKey(name), table.id);
    this.userTables.set(user.id, table.id);
    await Promise.all([left, this.changed(table)]);
  }

  /**
   * Start a game against bots. It goes straight into play: there's no lobby, since nobody else can
   * join. Its name isn't reserved, so two people with the same name can both play; it can't be
   * mistaken for another table, because names people choose can't contain a slash.
   */
  async startSolo(user: Actor, opponents: number): Promise<void> {
    const left = this.leaveFinishedTable(user);
    if (this.tableOf(user.id)) fail('ALREADY_AT_TABLE', 'Leave your current table first');

    const bots = createBots(opponents, user.name, this.options.rng);
    const you = { id: user.id, name: user.name };
    const { state, events } = createGame(
      [you, ...bots.map((b) => ({ id: b.id, name: b.name }))],
      this.options.rng,
    );
    const table: Table = {
      id: randomUUID(),
      name: `${user.name} // single player`,
      creatorId: user.id,
      status: 'playing',
      members: new Map([[user.id, you]]),
      game: state,
      solo: {
        bots: new Map(bots.map((b) => [b.id, b])),
        events: [],
        timer: null,
        changedAt: Date.now(),
      },
      autoDeal: null,
      eventCount: 0,
      chat: [],
      queue: Promise.resolve(),
    };
    this.tables.set(table.id, table);
    this.userTables.set(user.id, table.id);
    this.syncTimers(table);
    await Promise.all([left, this.changed(table, events)]);
  }

  /** Cancel single-player games nobody has touched for SOLO_DAYS. Returns how many. */
  async cancelForgotten(): Promise<number> {
    const cutoff = Date.now() - SOLO_DAYS * 24 * 60 * 60 * 1000;
    const forgotten = [...this.tables.values()].filter(
      (t) =>
        t.solo &&
        t.status === 'playing' &&
        t.solo.changedAt < cutoff &&
        !this.options.isConnected(t.creatorId),
    );
    await Promise.all(forgotten.map((table) => this.quitSolo(table)));
    return forgotten.length;
  }

  async join(user: Actor, name: string): Promise<void> {
    const tableId = this.activeNames.get(nameKey(name));
    const table = tableId ? this.tables.get(tableId) : undefined;
    if (table && table.members.has(user.id)) return; // already here: nothing to do

    const left = this.leaveFinishedTable(user);
    if (this.tableOf(user.id)) fail('ALREADY_AT_TABLE', 'Leave your current table first');
    if (!table) fail('TABLE_NOT_FOUND', `No table called "${name}"`);
    if (table.status !== 'lobby') fail('TABLE_STARTED', 'That game has already started');
    if (table.members.size >= MAX_PLAYERS) fail('TABLE_FULL', 'That table is full');

    table.members.set(user.id, { id: user.id, name: user.name });
    this.userTables.set(user.id, table.id);
    await Promise.all([left, this.changed(table)]);
  }

  /**
   * Leave the table. In the lobby you're simply removed (decision 18); if you created the table,
   * it's cancelled. During play you resign first, then leave. The host can't walk away from a game
   * in progress, since nobody else could cancel it or remove players: they resign (and keep
   * control, decision 16) or cancel the game instead. A single-player game simply ends.
   */
  async leave(user: Actor): Promise<void> {
    const table = this.requireTable(user);
    if (table.solo && table.status === 'playing') return this.quitSolo(table);
    if (table.status === 'playing' && table.creatorId === user.id) {
      fail('HOST_MUST_STAY', 'As the host, resign or cancel the game instead of leaving');
    }
    if (table.status === 'lobby' && table.creatorId === user.id) {
      this.closeLobby(table);
    } else if (table.status === 'playing' && this.isActivePlayer(table, user.id)) {
      const events = this.applyGame(table, {
        type: 'removePlayer',
        playerId: user.id,
        reason: 'resigned',
      });
      this.detach(table, user.id);
      return this.changed(table, events, [{ userId: user.id, reason: 'left' }]);
    }
    this.detach(table, user.id);
    return this.changed(table, [], [{ userId: user.id, reason: 'left' }]);
  }

  /** Resign from the game but stay at the table as a spectator. */
  async resign(user: Actor): Promise<void> {
    const table = this.requirePlaying(user);
    if (!this.isActivePlayer(table, user.id)) fail('NOT_A_PLAYER', "You're not playing");
    const events = this.applyGame(table, {
      type: 'removePlayer',
      playerId: user.id,
      reason: 'resigned',
    });
    return this.changed(table, events);
  }

  async start(user: Actor): Promise<void> {
    const table = this.requireCreator(user);
    if (table.status !== 'lobby') fail('TABLE_STARTED', 'The game has already started');
    if (table.members.size < MIN_PLAYERS) {
      fail('NOT_ENOUGH_PLAYERS', `You need at least ${MIN_PLAYERS} players to start`);
    }
    const { state, events } = createGame([...table.members.values()], this.options.rng);
    table.game = state;
    table.status = 'playing';
    this.syncTimers(table);
    return this.changed(table, events);
  }

  /** Cancel the table (decision 7). Members stay to see that it was cancelled. */
  async cancel(user: Actor): Promise<void> {
    const table = this.requireCreator(user);
    if (table.status === 'lobby') {
      this.closeLobby(table);
      return this.changed(table);
    }
    if (table.status === 'playing') {
      return this.changed(table, this.applyGame(table, { type: 'cancel' }));
    }
    fail('TABLE_CLOSED', 'That game is already over');
  }

  /** The creator removes someone from the table, and from the game if they're playing. */
  async kick(user: Actor, targetId: string): Promise<void> {
    const table = this.requireCreator(user);
    if (targetId === user.id) fail('CANNOT_KICK_SELF', "You can't remove yourself");
    if (!table.members.has(targetId)) fail('NOT_A_PLAYER', "That player isn't at this table");

    const events =
      table.status === 'playing' && this.isActivePlayer(table, targetId)
        ? this.applyGame(table, { type: 'removePlayer', playerId: targetId, reason: 'kicked' })
        : [];
    this.detach(table, targetId);
    return this.changed(table, events, [{ userId: targetId, reason: 'kicked' }]);
  }

  // --- game ---------------------------------------------------------------------------------

  /**
   * Make a move. Rejected with STALE_STATE if the client hadn't seen the latest version. In single
   * player you can also deal for a bot, rather than wait for it.
   */
  async move(user: Actor, version: number, move: GameMove): Promise<number> {
    const table = this.requirePlaying(user);
    const game = table.game as GameState;
    if (version !== game.version) {
      fail('STALE_STATE', 'The game has moved on; please try again');
    }
    const dealerId = game.players[game.dealerSeat]?.id ?? '';
    const forBot =
      move.type === 'deal' &&
      game.phase === 'awaitingDeal' &&
      this.isActivePlayer(table, user.id) &&
      (table.solo?.bots.has(dealerId) ?? false);
    const playerId = forBot ? dealerId : user.id;
    const action: Action =
      move.type === 'discard'
        ? { type: 'discard', playerId, card: move.card }
        : { type: move.type, playerId };
    const events = this.applyGame(table, action);
    const newVersion = (table.game as GameState).version;
    await this.changed(table, events);
    return newVersion;
  }

  // --- chat ---------------------------------------------------------------------------------

  /**
   * Say something to everyone at the table, whether playing or watching, at any stage. Like a move,
   * it's saved before anyone sees it; unlike a move, if it can't be saved it isn't sent.
   */
  async chat(user: Actor, text: string): Promise<void> {
    const table = this.requireTable(user);
    let sent = false;
    await this.enqueue(table, async () => {
      const message = await this.options.store.saveChat(table.id, user, text);
      table.chat = [...table.chat, message].slice(-CHAT_HISTORY);
      this.options.onChat(table, message);
      sent = true;
    });
    if (!sent) fail('INTERNAL', "Your message couldn't be sent. Please try again.");
  }

  /** Stop all timers and wait for pending saves (server shutdown). */
  async close(): Promise<void> {
    for (const table of this.tables.values()) this.clearTimers(table);
    await Promise.all([...this.tables.values()].map((t) => t.queue));
  }

  // --- internals ----------------------------------------------------------------------------

  private requireTable(user: Actor): Table {
    return this.tableOf(user.id) ?? fail('NOT_AT_TABLE', "You're not at a table");
  }

  private requirePlaying(user: Actor): Table {
    const table = this.requireTable(user);
    if (table.status !== 'playing' || !table.game) {
      fail('GAME_NOT_STARTED', 'No game is in progress');
    }
    return table;
  }

  private requireCreator(user: Actor): Table {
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
    const { solo } = table;
    if (solo) {
      for (const event of result.events) {
        if (event.type === 'dealt') solo.events = [];
        solo.events.push(event);
      }
      solo.changedAt = Date.now();
      if (solo.timer) clearTimeout(solo.timer);
      solo.timer = null;
      if (result.state.phase !== 'gameOver' && !this.isActivePlayer(table, table.creatorId)) {
        this.endSolo(table);
        return result.events;
      }
    }
    if (result.state.phase === 'gameOver') {
      table.status = result.state.cancelled ? 'cancelled' : 'finished';
      this.activeNames.delete(nameKey(table.name));
    }
    this.syncTimers(table);
    return result.events;
  }

  /**
   * The player is out of a single-player game with several bots left: it stops there. It counts as
   * finished, with no winner, rather than as cancelled.
   */
  private endSolo(table: Table): void {
    const result = table.game && apply(table.game, { type: 'cancel' }, this.options.rng);
    if (!result?.ok) throw new Error('could not end a single-player game');
    table.game = { ...result.state, cancelled: false };
    table.status = 'finished';
    this.clearTimers(table);
  }

  /** End a single-player game and take its player away from the table. */
  private quitSolo(table: Table): Promise<void> {
    const userId = table.creatorId;
    const events = this.applyGame(table, { type: 'cancel' });
    this.detach(table, userId);
    return this.changed(table, events, [{ userId, reason: 'left' }]);
  }

  /** Make sure the right timers are running for whatever the table is waiting for. */
  private syncTimers(table: Table): void {
    if (table.solo && !this.options.isConnected(table.creatorId)) {
      this.clearTimers(table); // started again when they're back
      return;
    }
    this.syncAutoDeal(table);
    this.syncBot(table, table.solo);
  }

  private clearTimers(table: Table): void {
    this.clearAutoDeal(table);
    if (table.solo?.timer) clearTimeout(table.solo.timer);
    if (table.solo) table.solo.timer = null;
  }

  /**
   * If it's a bot's turn, have it move after a pause: once to take a card or knock, and again to
   * throw one away, so people can follow. (Deals go through `syncAutoDeal`.)
   */
  private syncBot(table: Table, solo: Solo | null): void {
    const game = table.game;
    if (!solo || solo.timer || table.status !== 'playing' || !game?.round) return;
    const bot = solo.bots.get(game.players[game.round.currentSeat]?.id ?? '');
    if (!bot) return;

    const share = game.phase === 'awaitingDiscard' ? 0.4 : 0.6;
    const pause = this.options.botTurnMs * share * (0.7 + 0.6 * Math.random());
    const timer = this.afterPause(table, pause, () => {
      if (solo.timer !== timer) return; // stopped, or replaced, while waiting
      solo.timer = null;
      const now = table.game;
      if (table.status !== 'playing' || !now) return;
      // The bot gets its own view and the public events, never the game itself.
      const move = chooseMove(viewFor(now, bot.id), solo.events, bot, this.options.rng);
      if (!move) throw new Error('a bot had no move to make');
      void this.changed(table, this.applyGame(table, move));
    });
    solo.timer = timer;
  }

  /**
   * Decision 13: while waiting for the dealer, deal automatically after `autoDealMs`. A bot deals
   * sooner, and sooner still before the first round, when there are no results to look at.
   */
  private syncAutoDeal(table: Table): void {
    const waiting = table.status === 'playing' && table.game?.phase === 'awaitingDeal';
    if (!waiting) {
      this.clearAutoDeal(table);
      return;
    }
    const round = table.game?.roundNumber ?? 0;
    // A deal straight into a Scit Scat leaves us waiting again, but for the next dealer: start afresh.
    if (table.autoDeal?.round === round) return;
    this.clearAutoDeal(table);
    const { autoDealMs, botDealMs, botTurnMs } = this.options;
    const dealerId = table.game?.players[table.game.dealerSeat]?.id ?? '';
    const botDeals = table.solo?.bots.has(dealerId) ?? false;
    const wait = !botDeals ? autoDealMs : table.game?.lastRound ? botDealMs : botTurnMs;
    const timer = this.afterPause(table, wait, () => {
      if (table.autoDeal?.timer !== timer) return; // dealt, or stopped, while waiting
      table.autoDeal = null;
      const game = table.game;
      const dealer = game?.players[game.dealerSeat];
      if (table.status !== 'playing' || game?.phase !== 'awaitingDeal' || !dealer) return;
      void this.changed(table, this.applyGame(table, { type: 'deal', playerId: dealer.id }));
    });
    table.autoDeal = { at: Date.now() + wait, timer, round };
  }

  /**
   * Run a move the server makes by itself, after a pause and once earlier changes have been saved.
   * Updates show the table as it is when they're sent, so moving during a save would show people a
   * move that isn't saved yet.
   */
  private afterPause(table: Table, ms: number, move: () => void): NodeJS.Timeout {
    const timer = setTimeout(() => {
      void table.queue.then(move).catch((error: unknown) => this.options.onError(error));
    }, ms);
    timer.unref();
    return timer;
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
      this.clearTimers(table);
      this.tables.delete(table.id);
    }
  }

  /** Joining or creating a table quietly takes you away from one that has finished. */
  private leaveFinishedTable(user: Actor): Promise<void> {
    const table = this.tableOf(user.id);
    if (!table || isActive(table.status)) return Promise.resolve();
    this.detach(table, user.id);
    return this.changed(table, [], [{ userId: user.id, reason: 'left' }]);
  }

  /**
   * Record a change: save a snapshot taken now, then broadcast, on the table's queue. If saving
   * fails the error is reported and play carries on from memory.
   */
  private changed(
    table: Table,
    events: GameEvent[] = [],
    departed: TableChange['departed'] = [],
  ): Promise<void> {
    const snapshot = {
      id: table.id,
      name: table.name,
      creatorId: table.creatorId,
      status: table.status,
      memberIds: [...table.members.keys()],
      bots:
        table.solo &&
        [...table.solo.bots.values()].map(({ id, boldness, memory, carelessness }) => ({
          id,
          boldness,
          memory,
          carelessness,
        })),
      game: table.game,
      events,
      firstSeq: table.eventCount,
    };
    table.eventCount += events.length;
    return this.enqueue(table, async () => {
      try {
        await this.options.store.save(snapshot);
      } catch (error) {
        this.options.onError(error);
      }
      this.options.onChange({ table, events, departed });
    });
  }

  private enqueue(table: Table, task: () => Promise<void>): Promise<void> {
    const run = table.queue.then(task).catch((error: unknown) => this.options.onError(error));
    table.queue = run;
    return run;
  }
}
