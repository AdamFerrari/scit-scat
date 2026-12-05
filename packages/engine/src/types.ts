import type { Card } from './cards.ts';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const STARTING_CHIPS = 3;
export const HAND_SIZE = 3;

/**
 * - `active`: still in the game. A player with 0 chips is "on Grace" (see `isOnGrace`).
 * - `eliminated`: lost a round while on Grace.
 * - `resigned` / `kicked`: removed from play by choice or by the admin.
 */
export type PlayerStatus = 'active' | 'eliminated' | 'resigned' | 'kicked';

export interface PlayerState {
  id: string;
  name: string;
  chips: number;
  status: PlayerStatus;
  hand: Card[];
}

/**
 * - `awaitingDeal`: between rounds. `dealerSeat` is the player who must press Deal.
 *   `lastRound` holds the previous round's results, if any.
 * - `awaitingDraw`: the current player draws from the discard pile or the stock, or knocks.
 * - `awaitingDiscard`: the current player holds 4 cards and must discard 1.
 * - `gameOver`: one player remains (`winnerId`) or the game was cancelled.
 */
export type Phase = 'awaitingDeal' | 'awaitingDraw' | 'awaitingDiscard' | 'gameOver';

export interface RoundState {
  /** Face-down stock. The top card is the last element. */
  stock: Card[];
  /** Discard pile. The face-up top card is the last element; index 0 is the bottom. */
  discard: Card[];
  currentSeat: number;
  knockerSeat: number | null;
  /** The card just drawn by the current player while in `awaitingDiscard`. */
  drawnCard: Card | null;
}

export interface RevealedHand {
  playerId: string;
  hand: Card[];
  score: number;
}

export interface RoundResult {
  roundNumber: number;
  /** `scitScat` covers both a dealt 31 and a 31 made during play. */
  endReason: 'knock' | 'scitScat';
  dealtScitScat: boolean;
  scitScatPlayerIds: string[];
  /** Every active player's hand at the end of the round, in seat order. */
  hands: RevealedHand[];
  /** Players who lost the round (lowest score, or everyone without Scit Scat). */
  loserIds: string[];
  /** Losers who paid a chip into the pot. */
  paidIds: string[];
  /** Losers who were on Grace and are now out. */
  eliminatedIds: string[];
  /**
   * True when the round doesn't count: every remaining player would have been eliminated,
   * or every remaining player was dealt Scit Scat. Nobody pays and nobody is eliminated.
   */
  doOver: boolean;
}

export interface GameState {
  /** Increments on every successful action. Used by clients to reject stale actions. */
  version: number;
  /** Players in seat order. Clockwise means increasing index (wrapping). */
  players: PlayerState[];
  pot: number;
  /** Total chips in play (chips + pot); constant for the whole game. */
  totalChips: number;
  /** The dealer of the current round, or of the next round while `awaitingDeal`. */
  dealerSeat: number;
  phase: Phase;
  /** 0 before the first deal. */
  roundNumber: number;
  round: RoundState | null;
  lastRound: RoundResult | null;
  winnerId: string | null;
  cancelled: boolean;
}

export type RemovalReason = 'resigned' | 'kicked';

export type Action =
  | { type: 'deal'; playerId: string }
  | { type: 'drawDiscard'; playerId: string }
  | { type: 'drawStock'; playerId: string }
  | { type: 'discard'; playerId: string; card: Card }
  | { type: 'knock'; playerId: string }
  | { type: 'removePlayer'; playerId: string; reason: RemovalReason }
  | { type: 'cancel' };

export type ActionType = Action['type'];

/** Every event is public: safe to broadcast to all players and spectators. */
export type GameEvent =
  | { type: 'gameStarted'; seatOrder: string[]; dealerId: string }
  | { type: 'dealt'; roundNumber: number; dealerId: string; discardTop: Card }
  | { type: 'drew'; playerId: string; source: 'discard'; card: Card }
  | { type: 'drew'; playerId: string; source: 'stock' }
  | { type: 'discarded'; playerId: string; card: Card }
  | { type: 'knocked'; playerId: string }
  | { type: 'stockReshuffled'; cardCount: number }
  | { type: 'scitScat'; playerIds: string[]; dealt: boolean }
  | { type: 'roundEnded'; result: RoundResult }
  | { type: 'playerRemoved'; playerId: string; reason: RemovalReason; chipsToPot: number }
  | { type: 'gameOver'; winnerId: string; potWon: number }
  | { type: 'gameCancelled' };

export type EngineErrorCode =
  | 'GAME_OVER'
  | 'UNKNOWN_PLAYER'
  | 'PLAYER_NOT_ACTIVE'
  | 'WRONG_PHASE'
  | 'NOT_DEALER'
  | 'NOT_YOUR_TURN'
  | 'ALREADY_KNOCKED'
  | 'CARD_NOT_IN_HAND';

export interface EngineError {
  code: EngineErrorCode;
  message: string;
}

export type ApplyResult =
  { ok: true; state: GameState; events: GameEvent[] } | { ok: false; error: EngineError };

export function isOnGrace(player: PlayerState): boolean {
  return player.status === 'active' && player.chips === 0;
}
