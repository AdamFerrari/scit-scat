import { type Card, scoreHand } from './cards.ts';
import {
  type ActionType,
  type GameState,
  isOnGrace,
  type Phase,
  type PlayerStatus,
  type RoundResult,
} from './types.ts';

export interface PlayerSummary {
  id: string;
  name: string;
  seat: number;
  chips: number;
  status: PlayerStatus;
  onGrace: boolean;
  cardCount: number;
  isDealer: boolean;
  isCurrent: boolean;
  isKnocker: boolean;
}

export interface YourView {
  id: string;
  seat: number;
  status: PlayerStatus;
  hand: Card[];
  score: number;
  /** The card you just drew, while you are choosing a discard. */
  drawnCard: Card | null;
  /** The game moves you can make right now. */
  legalActions: ActionType[];
}

/** Everything one viewer is allowed to see. Contains no other player's cards or the stock order. */
export interface GameView {
  version: number;
  phase: Phase;
  roundNumber: number;
  pot: number;
  players: PlayerSummary[];
  /** The current dealer, or the next dealer while waiting for the deal. */
  dealerId: string | null;
  currentPlayerId: string | null;
  knockerId: string | null;
  discardTop: Card | null;
  discardCount: number;
  stockCount: number;
  lastRound: RoundResult | null;
  winnerId: string | null;
  cancelled: boolean;
  /** Null for spectators who aren't seated in this game. */
  you: YourView | null;
}

/** The view for one seated player. Unknown ids get the spectator view. */
export function viewFor(state: GameState, playerId: string): GameView {
  const view = publicView(state);
  const seat = state.players.findIndex((p) => p.id === playerId);
  const me = state.players[seat];
  if (!me) return view;

  const isCurrent = state.round?.currentSeat === seat && me.status === 'active';
  view.you = {
    id: me.id,
    seat,
    status: me.status,
    hand: [...me.hand],
    score: me.hand.length > 0 ? scoreHand(me.hand) : 0,
    drawnCard: isCurrent && state.round?.drawnCard ? { ...state.round.drawnCard } : null,
    legalActions: legalActions(state, playerId),
  };
  return view;
}

/** The view for spectators: public information only. */
export function publicView(state: GameState): GameView {
  const r = state.round;
  const inPlay = state.phase !== 'gameOver';
  const idAt = (seat: number | null | undefined): string | null =>
    seat === null || seat === undefined ? null : (state.players[seat]?.id ?? null);

  return {
    version: state.version,
    phase: state.phase,
    roundNumber: state.roundNumber,
    pot: state.pot,
    players: state.players.map((p, seat) => ({
      id: p.id,
      name: p.name,
      seat,
      chips: p.chips,
      status: p.status,
      onGrace: isOnGrace(p),
      cardCount: p.hand.length,
      isDealer: inPlay && seat === state.dealerSeat,
      isCurrent: r?.currentSeat === seat,
      isKnocker: r?.knockerSeat === seat,
    })),
    dealerId: inPlay ? idAt(state.dealerSeat) : null,
    currentPlayerId: idAt(r?.currentSeat),
    knockerId: idAt(r?.knockerSeat),
    discardTop: r?.discard.at(-1) ? { ...(r.discard.at(-1) as Card) } : null,
    discardCount: r?.discard.length ?? 0,
    stockCount: r?.stock.length ?? 0,
    lastRound: state.lastRound ? structuredClone(state.lastRound) : null,
    winnerId: state.winnerId,
    cancelled: state.cancelled,
    you: null,
  };
}

/** The game moves this player can make right now (resigning is always possible while active). */
export function legalActions(state: GameState, playerId: string): ActionType[] {
  const seat = state.players.findIndex((p) => p.id === playerId);
  if (state.players[seat]?.status !== 'active') return [];

  switch (state.phase) {
    case 'awaitingDeal':
      return seat === state.dealerSeat ? ['deal'] : [];
    case 'awaitingDraw':
      if (state.round?.currentSeat !== seat) return [];
      return state.round.knockerSeat === null
        ? ['drawDiscard', 'drawStock', 'knock']
        : ['drawDiscard', 'drawStock'];
    case 'awaitingDiscard':
      return state.round?.currentSeat === seat ? ['discard'] : [];
    case 'gameOver':
      return [];
  }
}
