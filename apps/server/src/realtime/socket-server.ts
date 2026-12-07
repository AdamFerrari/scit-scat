import type { FastifyInstance } from 'fastify';
import { Server, type Socket } from 'socket.io';
import type { z } from 'zod';
import type { Rng } from '@scit-scat/engine';
import {
  type AckResult,
  ChatRequest,
  type ClientToServerEvents,
  CreateTableRequest,
  EmptyRequest,
  GameActionRequest,
  JoinTableRequest,
  KickRequest,
  type ServerToClientEvents,
  StartSoloRequest,
} from '@scit-scat/protocol';
import { hashToken, type SessionRepository } from '../auth/sessions.ts';
import type { User } from '../auth/user.ts';
import type { UserRepository } from '../auth/users.ts';
import type { Config } from '../config.ts';
import { allowedOrigin, clientIp } from '../http/security.ts';
import type { TableStore } from '../tables/store.ts';
import { AppError, type TableChange, TableService } from '../tables/table-service.ts';
import { RateLimiter } from './rate-limit.ts';

interface SocketData {
  user: User;
  /** Which session the socket signed in with, so signing out can close it. */
  sessionHash: string;
}

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, object, SocketData>;
export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

/** Attach Socket.IO to the Fastify server and wire it to the table service. */
export function attachRealtime(
  app: FastifyInstance,
  config: Config,
  deps: { sessions: SessionRepository; users: UserRepository; store: TableStore; rng: Rng },
): { io: GameServer; tables: TableService } {
  const connectLimit = new RateLimiter(config.RATE_LIMIT_SOCKETS, 60_000);
  const io: GameServer = new Server(app.server, {
    serveClient: false,
    maxHttpBufferSize: 16 * 1024,
    // Runs once per new connection. Browsers always send Origin on the handshake: accept only
    // ours, so another site can't open a socket with the player's cookies. (Non-browser clients
    // send none, and have no cookies to abuse.) Also limit how fast one IP can connect.
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      const ok =
        (origin === undefined || allowedOrigin(config, origin, req.headers.host)) &&
        connectLimit.take(clientIp(config, req));
      callback(null, ok);
    },
  });

  // Per-user limits, shared across a user's tabs. Generous for people, tight for scripts.
  const limits = {
    move: new RateLimiter(config.RATE_LIMIT_MOVES, 10_000),
    table: new RateLimiter(config.RATE_LIMIT_TABLE, 60_000),
    chat: new RateLimiter(config.RATE_LIMIT_CHAT, 10_000),
  };
  const pruner = setInterval(() => {
    limits.move.prune();
    limits.table.prune();
    limits.chat.prune();
    connectLimit.prune();
  }, 60_000);
  pruner.unref();

  /** Open sockets per user (a user may have several tabs open). */
  const sockets = new Map<string, Set<GameSocket>>();
  const socketsOf = (userId: string) => sockets.get(userId) ?? new Set<GameSocket>();

  const tables = new TableService({
    autoDealMs: config.AUTO_DEAL_MS,
    botTurnMs: config.BOT_TURN_MS,
    botDealMs: config.BOT_DEAL_MS,
    rng: deps.rng,
    store: deps.store,
    isConnected: (userId) => socketsOf(userId).size > 0,
    onChange: publish,
    onChat: (table, message) => {
      for (const member of table.members.values()) {
        for (const socket of socketsOf(member.id)) socket.emit('chat:message', message);
      }
    },
    onError: (error) => app.log.error({ err: error }, 'table save or timer failed'),
  });

  /** Send each member their own view of the table, plus the public events. */
  function publish({ table, events, departed }: TableChange): void {
    // A line per game milestone: ids and counts only, never cards.
    for (const event of events) {
      if (event.type === 'gameStarted') {
        app.log.info(
          {
            tableId: table.id,
            players: event.seatOrder.length,
            singlePlayer: table.solo !== null,
          },
          'game started',
        );
      } else if (event.type === 'gameOver') {
        app.log.info({ tableId: table.id, winnerId: event.winnerId }, 'game won');
      } else if (event.type === 'gameCancelled') {
        app.log.info({ tableId: table.id }, 'game cancelled');
      }
    }
    const version = table.game?.version ?? 0;
    for (const member of table.members.values()) {
      const state = tables.stateFor(table, member.id);
      for (const socket of socketsOf(member.id)) {
        if (events.length > 0) socket.emit('game:events', { version, events });
        socket.emit('table:state', state);
      }
    }
    for (const { userId, reason } of departed) {
      // Already at another table: its state may have been sent first, and this would undo it.
      if (tables.tableOf(userId)) continue;
      for (const socket of socketsOf(userId)) socket.emit('table:state', null, reason);
    }
  }

  /** Catch a socket up on its table's recent chat. Send after the table's state. */
  function sendChatHistory(socket: GameSocket): void {
    const table = tables.tableOf(socket.data.user.id);
    if (table && table.chat.length > 0) {
      socket.emit('chat:history', { tableId: table.id, messages: table.chat });
    }
  }

  // Signing out (or signing in again) ends the session: close the sockets that used it.
  deps.sessions.onDestroyed((tokenHash) => {
    for (const mine of sockets.values()) {
      for (const socket of mine) {
        if (socket.data.sessionHash === tokenHash) socket.disconnect(true);
      }
    }
  });

  // Authenticate the handshake from the session cookie.
  io.use((socket, next) => {
    const cookies = app.parseCookie(socket.request.headers.cookie ?? '');
    const token = cookies[deps.sessions.cookieName];
    deps.sessions
      .lookup(token)
      .then((user) => {
        if (!user || !token) return next(new Error('NOT_LOGGED_IN'));
        socket.data.user = user;
        socket.data.sessionHash = hashToken(token);
        next();
      })
      .catch((error: unknown) => {
        app.log.error({ err: error }, 'session lookup failed');
        next(new Error('SERVER_ERROR'));
      });
  });

  io.on('connection', (socket: GameSocket) => {
    const { user } = socket.data;
    const mine = sockets.get(user.id) ?? new Set<GameSocket>();
    sockets.set(user.id, mine);
    mine.add(socket);

    // Bring the new connection up to date; tell the table if this user just came online.
    const table = tables.tableOf(user.id);
    if (!table) socket.emit('table:state', null);
    else if (mine.size === 1) void tables.touch(user.id).then(() => sendChatHistory(socket));
    else {
      socket.emit('table:state', tables.stateFor(table, user.id));
      sendChatHistory(socket);
    }

    socket.on('disconnect', () => {
      mine.delete(socket);
      if (mine.size === 0) {
        sockets.delete(user.id);
        void tables.touch(user.id);
      }
    });

    handle(socket, 'table:create', limits.table, CreateTableRequest, async (u, req) => {
      // Re-read the user so a promotion to admin takes effect without signing in again.
      const fresh = (await deps.users.byId(u.id)) ?? u;
      await tables.create(fresh, req.name);
      return {};
    });
    handle(socket, 'solo:start', limits.table, StartSoloRequest, async (u, req) => {
      await tables.startSolo(u, req.opponents);
      return {};
    });
    handle(socket, 'table:join', limits.table, JoinTableRequest, async (u, req) => {
      await tables.join(u, req.name);
      for (const s of socketsOf(u.id)) sendChatHistory(s);
      return {};
    });
    handle(socket, 'table:leave', limits.table, EmptyRequest, async (u) => {
      await tables.leave(u);
      return {};
    });
    handle(socket, 'game:resign', limits.table, EmptyRequest, async (u) => {
      await tables.resign(u);
      return {};
    });
    handle(socket, 'table:start', limits.table, EmptyRequest, async (u) => {
      await tables.start(u);
      return {};
    });
    handle(socket, 'table:cancel', limits.table, EmptyRequest, async (u) => {
      await tables.cancel(u);
      return {};
    });
    handle(socket, 'table:kick', limits.table, KickRequest, async (u, req) => {
      await tables.kick(u, req.playerId);
      return {};
    });
    handle(socket, 'chat:send', limits.chat, ChatRequest, async (u, req) => {
      await tables.chat(u, req.text);
      return {};
    });
    handle(socket, 'game:action', limits.move, GameActionRequest, async (u, req) => ({
      version: await tables.move(u, req.version, req.move),
    }));
  });

  /**
   * Register a request handler: check the rate limit, validate the payload, run it, and answer
   * through the ack. Requests without an ack callback are ignored.
   */
  function handle<S extends z.ZodType>(
    socket: GameSocket,
    event: keyof ClientToServerEvents,
    limiter: RateLimiter,
    schema: S,
    run: (user: User, request: z.output<S>) => Promise<object>,
  ): void {
    const listener = async (payload: unknown, ack: unknown) => {
      if (typeof ack !== 'function') return;
      const reply = ack as (result: AckResult) => void;
      if (!limiter.take(socket.data.user.id)) {
        reply({
          ok: false,
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many requests. Wait a moment and try again.',
          },
        });
        return;
      }
      const parsed = schema.safeParse(payload);
      if (!parsed.success) {
        reply({
          ok: false,
          error: {
            code: 'INVALID_REQUEST',
            message: parsed.error.issues[0]?.message ?? 'Invalid request',
          },
        });
        return;
      }
      try {
        reply({ ok: true, ...(await run(socket.data.user, parsed.data)) });
      } catch (error) {
        if (error instanceof AppError) {
          reply({ ok: false, error: { code: error.code, message: error.message } });
        } else {
          app.log.error({ err: error, event }, 'request failed');
          reply({ ok: false, error: { code: 'INTERNAL', message: 'Something went wrong' } });
        }
      }
    };
    (socket as unknown as Socket).on(event, listener);
  }

  app.addHook('preClose', async () => {
    clearInterval(pruner);
    io.disconnectSockets(true);
    io.engine.close();
    await tables.close();
  });

  return { io, tables };
}
