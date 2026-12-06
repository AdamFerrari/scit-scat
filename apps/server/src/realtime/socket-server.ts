import type { FastifyInstance } from 'fastify';
import { Server, type Socket } from 'socket.io';
import type { z } from 'zod';
import { cryptoRng } from '@scit-scat/engine';
import {
  type AckResult,
  type ClientToServerEvents,
  CreateTableRequest,
  EmptyRequest,
  GameActionRequest,
  JoinTableRequest,
  KickRequest,
  type ServerToClientEvents,
} from '@scit-scat/protocol';
import { SESSION_COOKIE, type SessionRepository } from '../auth/sessions.ts';
import type { User } from '../auth/user.ts';
import type { UserRepository } from '../auth/users.ts';
import type { Config } from '../config.ts';
import type { TableStore } from '../tables/store.ts';
import { AppError, type TableChange, TableService } from '../tables/table-service.ts';
import { RateLimiter } from './rate-limit.ts';

interface SocketData {
  user: User;
}

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, object, SocketData>;
export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

/**
 * Browsers always send Origin on a WebSocket handshake. Accept only our own origin, so another
 * site can't open a socket using the player's cookies. (Non-browser clients send no Origin.)
 */
function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Attach Socket.IO to the Fastify server and wire it to the table service. */
export function attachRealtime(
  app: FastifyInstance,
  config: Config,
  deps: { sessions: SessionRepository; users: UserRepository; store: TableStore },
): { io: GameServer; tables: TableService } {
  const io: GameServer = new Server(app.server, {
    serveClient: false,
    maxHttpBufferSize: 16 * 1024,
    allowRequest: (req, callback) => {
      callback(null, sameOrigin(req.headers.origin, req.headers.host));
    },
  });

  // Per-user limits, shared across a user's tabs. Generous for people, tight for scripts.
  const limits = {
    move: new RateLimiter(config.RATE_LIMIT_MOVES, 10_000),
    table: new RateLimiter(config.RATE_LIMIT_TABLE, 60_000),
  };
  const pruner = setInterval(() => {
    limits.move.prune();
    limits.table.prune();
  }, 60_000);
  pruner.unref();

  /** Open sockets per user (a user may have several tabs open). */
  const sockets = new Map<string, Set<GameSocket>>();
  const socketsOf = (userId: string) => sockets.get(userId) ?? new Set<GameSocket>();

  const tables = new TableService({
    autoDealMs: config.AUTO_DEAL_MS,
    rng: cryptoRng(),
    store: deps.store,
    isConnected: (userId) => socketsOf(userId).size > 0,
    onChange: publish,
    onError: (error) => app.log.error({ err: error }, 'table save or timer failed'),
  });

  /** Send each member their own view of the table, plus the public events. */
  function publish({ table, events, departed }: TableChange): void {
    const version = table.game?.version ?? 0;
    for (const member of table.members.values()) {
      const state = tables.stateFor(table, member.id);
      for (const socket of socketsOf(member.id)) {
        if (events.length > 0) socket.emit('game:events', { version, events });
        socket.emit('table:state', state);
      }
    }
    for (const { userId, reason } of departed) {
      for (const socket of socketsOf(userId)) socket.emit('table:state', null, reason);
    }
  }

  // Authenticate the handshake from the session cookie.
  io.use((socket, next) => {
    const cookies = app.parseCookie(socket.request.headers.cookie ?? '');
    deps.sessions
      .lookup(cookies[SESSION_COOKIE])
      .then((user) => {
        if (!user) return next(new Error('NOT_LOGGED_IN'));
        socket.data.user = user;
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
    else if (mine.size === 1) tables.touch(user.id);
    else socket.emit('table:state', tables.stateFor(table, user.id));

    socket.on('disconnect', () => {
      mine.delete(socket);
      if (mine.size === 0) {
        sockets.delete(user.id);
        tables.touch(user.id);
      }
    });

    handle(socket, 'table:create', limits.table, CreateTableRequest, async (u, req) => {
      // Re-read the user so a promotion to admin takes effect without signing in again.
      const fresh = (await deps.users.byId(u.id)) ?? u;
      await tables.create(fresh, req.name);
      return {};
    });
    handle(socket, 'table:join', limits.table, JoinTableRequest, async (u, req) => {
      await tables.join(u, req.name);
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
