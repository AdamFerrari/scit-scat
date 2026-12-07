import { RANKS, SUITS } from '@scit-scat/engine';
import { z } from 'zod';

// Every client-to-server payload is untrusted and parsed with these schemas.

/** Collapse runs of whitespace and trim. */
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

export const DisplayName = z
  .string()
  .transform(tidy)
  .pipe(
    z
      .string()
      .min(1, 'Enter a name')
      .max(24, 'Names can be at most 24 characters')
      .regex(/^[^\p{C}]+$/u, 'Names cannot contain control characters'),
  );

export const TableName = z
  .string()
  .transform(tidy)
  .pipe(
    z
      .string()
      .min(2, 'Table names need at least 2 characters')
      .max(32, 'Table names can be at most 32 characters')
      .regex(
        /^[\p{L}\p{N}][\p{L}\p{N} '_-]*$/u,
        'Use letters, numbers, spaces, apostrophes, hyphens and underscores',
      ),
  );

export const CardSchema = z.object({ rank: z.enum(RANKS), suit: z.enum(SUITS) }).strict();

export const DevLoginRequest = z
  .object({ name: DisplayName, admin: z.boolean().optional() })
  .strict();
export type DevLoginRequest = z.input<typeof DevLoginRequest>;

export const CreateTableRequest = z.object({ name: TableName }).strict();
export type CreateTableRequest = z.input<typeof CreateTableRequest>;

export const JoinTableRequest = z.object({ name: TableName }).strict();
export type JoinTableRequest = z.input<typeof JoinTableRequest>;

export const MAX_OPPONENTS = 4;

/** Start a single-player game against this many bots. */
export const StartSoloRequest = z
  .object({ opponents: z.number().int().min(1).max(MAX_OPPONENTS) })
  .strict();
export type StartSoloRequest = z.input<typeof StartSoloRequest>;

export const EmptyRequest = z.object({}).strict();
export type EmptyRequest = z.input<typeof EmptyRequest>;

export const KickRequest = z.object({ playerId: z.string().min(1).max(64) }).strict();
export type KickRequest = z.input<typeof KickRequest>;

export const MAX_CHAT_LENGTH = 200;

/**
 * A chat message. Emoji are fine, including ones built from several characters, so unlike names
 * this allows joiners; it refuses control characters and the marks that reverse text direction.
 */
export const ChatText = z
  .string()
  .transform(tidy)
  .pipe(
    z
      .string()
      .min(1, 'Type a message')
      .max(MAX_CHAT_LENGTH, `Messages can be at most ${MAX_CHAT_LENGTH} characters`)
      .regex(
        /^[^\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069]*$/u,
        "That message has characters that can't be sent",
      )
      .regex(/[\p{L}\p{N}\p{P}\p{S}]/u, 'Type a message'),
  );

export const ChatRequest = z.object({ text: ChatText }).strict();
export type ChatRequest = z.input<typeof ChatRequest>;

export const GameMove = z.discriminatedUnion('type', [
  z.object({ type: z.literal('deal') }).strict(),
  z.object({ type: z.literal('drawDiscard') }).strict(),
  z.object({ type: z.literal('drawStock') }).strict(),
  z.object({ type: z.literal('knock') }).strict(),
  z.object({ type: z.literal('discard'), card: CardSchema }).strict(),
]);
export type GameMove = z.infer<typeof GameMove>;

/**
 * A move in the game. `version` is the game version the client last saw; the server rejects the
 * move with STALE_STATE if the game has moved on (e.g. a double tap).
 */
export const GameActionRequest = z
  .object({ version: z.number().int().nonnegative(), move: GameMove })
  .strict();
export type GameActionRequest = z.input<typeof GameActionRequest>;
