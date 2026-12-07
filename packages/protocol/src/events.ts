import type { GameEvent, GameView } from '@scit-scat/engine';
import type { ErrorInfo } from './errors.ts';
import type {
  ChatRequest,
  CreateTableRequest,
  EmptyRequest,
  GameActionRequest,
  JoinTableRequest,
  KickRequest,
  StartSoloRequest,
} from './requests.ts';

export type TableStatus = 'lobby' | 'playing' | 'finished' | 'cancelled';

export interface TableMember {
  id: string;
  name: string;
  connected: boolean;
  /** An automated opponent in a single-player game. Always connected. */
  bot: boolean;
}

/** Everything one user sees about the table they're at. Sent whenever anything changes. */
export interface TableState {
  id: string;
  name: string;
  status: TableStatus;
  creatorId: string;
  youAreCreator: boolean;
  /** You're playing against bots, and nobody else can join. */
  singlePlayer: boolean;
  /** Users at the table, in join order. Includes spectators (players who are out). */
  members: TableMember[];
  /** Your view of the game, or null before play starts. */
  game: GameView | null;
  /** When the server will deal automatically (epoch ms), while waiting for the dealer. */
  autoDealAt: number | null;
  /** The server's clock when this state was sent, so clients can correct for clock skew. */
  serverNow: number;
}

/** A message to everyone at the table. Ids increase over time. */
export interface ChatMessage {
  id: number;
  fromId: string;
  name: string;
  text: string;
  /** When it was sent (epoch ms). */
  at: number;
}

/** Why you're no longer at a table (sent with a null table state). */
export type DepartureReason = 'left' | 'kicked';

export type AckResult<T extends object = object> =
  ({ ok: true } & T) | { ok: false; error: ErrorInfo };

export type Ack<T extends object = object> = (result: AckResult<T>) => void;

export interface ClientToServerEvents {
  'table:create': (req: CreateTableRequest, ack: Ack) => void;
  /** Start a game against bots, at a table of your own. Anyone signed in can. */
  'solo:start': (req: StartSoloRequest, ack: Ack) => void;
  'table:join': (req: JoinTableRequest, ack: Ack) => void;
  /**
   * Leave the table. During play this resigns you from the game first, or in single player, ends it.
   */
  'table:leave': (req: EmptyRequest, ack: Ack) => void;
  /** Resign from the game but stay at the table as a spectator. */
  'game:resign': (req: EmptyRequest, ack: Ack) => void;
  'table:start': (req: EmptyRequest, ack: Ack) => void;
  'table:cancel': (req: EmptyRequest, ack: Ack) => void;
  'table:kick': (req: KickRequest, ack: Ack) => void;
  'game:action': (req: GameActionRequest, ack: Ack<{ version: number }>) => void;
  'chat:send': (req: ChatRequest, ack: Ack) => void;
}

export interface ServerToClientEvents {
  /** Your table's current state, or null if you're not at a table. */
  'table:state': (state: TableState | null, departure?: DepartureReason) => void;
  /** Public game events, in order, for the action feed. `version` is the game version after them. */
  'game:events': (batch: { version: number; events: GameEvent[] }) => void;
  'chat:message': (message: ChatMessage) => void;
  /**
   * The table's recent chat, oldest first, sent after `table:state` when you join or connect. May
   * repeat messages you've already had.
   */
  'chat:history': (history: { tableId: string; messages: ChatMessage[] }) => void;
}
