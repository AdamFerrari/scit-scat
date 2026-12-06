import { type Card, createDeck, isScitScat, sameCard, scitScatExtra, scoreHand } from './cards.ts';
import { type Rng, shuffle } from './rng.ts';
import {
  type Action,
  type ApplyResult,
  type EngineError,
  type EngineErrorCode,
  type GameEvent,
  type GameState,
  HAND_SIZE,
  MAX_PLAYERS,
  MIN_PLAYERS,
  type Phase,
  type PlayerState,
  type RemovalReason,
  type RoundResult,
  type RoundState,
  STARTING_CHIPS,
} from './types.ts';

export interface NewPlayer {
  id: string;
  name: string;
}

/**
 * Start a game. Seats are shuffled, which randomizes both the play order and the first dealer
 * (seat 0 deals first). Throws on an invalid player list: that is a caller bug, not a game move.
 */
export function createGame(
  players: readonly NewPlayer[],
  rng: Rng,
): { state: GameState; events: GameEvent[] } {
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
    throw new Error(`A game needs ${MIN_PLAYERS}–${MAX_PLAYERS} players, got ${players.length}`);
  }
  if (new Set(players.map((p) => p.id)).size !== players.length) {
    throw new Error('Player ids must be unique');
  }

  const seated: PlayerState[] = shuffle(players, rng).map((p) => ({
    id: p.id,
    name: p.name,
    chips: STARTING_CHIPS,
    status: 'active',
    hand: [],
  }));

  const state: GameState = {
    version: 0,
    players: seated,
    pot: 0,
    totalChips: STARTING_CHIPS * seated.length,
    dealerSeat: 0,
    phase: 'awaitingDeal',
    roundNumber: 0,
    round: null,
    lastRound: null,
    winnerId: null,
    cancelled: false,
  };

  return {
    state,
    events: [
      { type: 'gameStarted', seatOrder: seated.map((p) => p.id), dealerId: seated[0]?.id ?? '' },
    ],
  };
}

/**
 * Apply one action. Pure: the input state is never modified. On success the returned state's
 * `version` is one higher. Illegal actions return an error and change nothing.
 */
export function apply(state: GameState, action: Action, rng: Rng): ApplyResult {
  if (state.phase === 'gameOver') return fail('GAME_OVER', 'The game is over');

  const ctx: Ctx = { s: structuredClone(state), rng, events: [] };
  const error = handle(ctx, action);
  if (error) return { ok: false, error };

  ctx.s.version += 1;
  return { ok: true, state: ctx.s, events: ctx.events };
}

// ---------------------------------------------------------------------------------------------

interface Ctx {
  s: GameState;
  rng: Rng;
  events: GameEvent[];
}

class RuleError extends Error {
  readonly error: EngineError;
  constructor(error: EngineError) {
    super(error.message);
    this.error = error;
  }
}

function fail(code: EngineErrorCode, message: string): { ok: false; error: EngineError } {
  return { ok: false, error: { code, message } };
}

function reject(code: EngineErrorCode, message: string): never {
  throw new RuleError({ code, message });
}

function handle(ctx: Ctx, action: Action): EngineError | null {
  try {
    switch (action.type) {
      case 'deal':
        deal(ctx, action.playerId);
        break;
      case 'drawDiscard':
        drawDiscard(ctx, action.playerId);
        break;
      case 'drawStock':
        drawStock(ctx, action.playerId);
        break;
      case 'discard':
        discard(ctx, action.playerId, action.card);
        break;
      case 'knock':
        knock(ctx, action.playerId);
        break;
      case 'removePlayer':
        removePlayer(ctx, action.playerId, action.reason);
        break;
      case 'cancel':
        cancel(ctx);
        break;
    }
    return null;
  } catch (err) {
    if (err instanceof RuleError) return err.error;
    throw err;
  }
}

// --- lookups ---------------------------------------------------------------------------------

function seatOf(s: GameState, playerId: string): number {
  const seat = s.players.findIndex((p) => p.id === playerId);
  if (seat === -1) reject('UNKNOWN_PLAYER', `Unknown player ${playerId}`);
  return seat;
}

function player(s: GameState, seat: number): PlayerState {
  const p = s.players[seat];
  if (!p) throw new Error(`No player at seat ${seat}`);
  return p;
}

function activeSeat(s: GameState, playerId: string): number {
  const seat = seatOf(s, playerId);
  if (player(s, seat).status !== 'active') {
    reject('PLAYER_NOT_ACTIVE', `${player(s, seat).name} is no longer in the game`);
  }
  return seat;
}

function round(s: GameState): RoundState {
  if (!s.round) throw new Error('No round in progress');
  return s.round;
}

/** The first active seat strictly clockwise from `from`, or -1 if there is none. */
export function nextActiveSeat(s: GameState, from: number): number {
  const n = s.players.length;
  for (let step = 1; step <= n; step++) {
    const seat = (from + step) % n;
    if (player(s, seat).status === 'active') return seat;
  }
  return -1;
}

function activePlayers(s: GameState): PlayerState[] {
  return s.players.filter((p) => p.status === 'active');
}

/** Checks that it's this player's turn and the game is in `phase`. Returns their seat. */
function requireTurn(s: GameState, playerId: string, phase: Phase): number {
  const seat = activeSeat(s, playerId);
  if (s.phase !== 'awaitingDraw' && s.phase !== 'awaitingDiscard') {
    reject('WRONG_PHASE', 'No round is in progress');
  }
  if (round(s).currentSeat !== seat) reject('NOT_YOUR_TURN', "It isn't your turn");
  if (s.phase !== phase) {
    reject(
      'WRONG_PHASE',
      phase === 'awaitingDraw' ? 'You must discard a card first' : 'You must draw a card first',
    );
  }
  return seat;
}

// --- actions ---------------------------------------------------------------------------------

function deal(ctx: Ctx, playerId: string): void {
  const seat = activeSeat(ctx.s, playerId);
  if (ctx.s.phase !== 'awaitingDeal') reject('WRONG_PHASE', 'A round is already in progress');
  if (seat !== ctx.s.dealerSeat) reject('NOT_DEALER', "It isn't your deal");
  dealRound(ctx, shuffle(createDeck(), ctx.rng));
}

/**
 * Deal from `deck` (top card = last element): one card at a time, clockwise from the dealer's
 * left, until each active player has 3; then flip one card to start the discard pile.
 */
function dealRound(ctx: Ctx, deck: readonly Card[]): void {
  const { s } = ctx;
  const stock = [...deck];
  const draw = (): Card => {
    const card = stock.pop();
    if (!card) throw new Error('Deck ran out while dealing');
    return card;
  };

  for (const p of s.players) p.hand = [];
  const order: number[] = [];
  for (let seat = nextActiveSeat(s, s.dealerSeat); !order.includes(seat);) {
    order.push(seat);
    seat = nextActiveSeat(s, seat);
  }
  for (let pass = 0; pass < HAND_SIZE; pass++) {
    for (const seat of order) player(s, seat).hand.push(draw());
  }
  const discardTop = draw();

  s.roundNumber += 1;
  s.lastRound = null;
  s.phase = 'awaitingDraw';
  s.round = {
    stock,
    discard: [discardTop],
    currentSeat: nextActiveSeat(s, s.dealerSeat),
    knockerSeat: null,
    drawnCard: null,
  };
  ctx.events.push({
    type: 'dealt',
    roundNumber: s.roundNumber,
    dealerId: player(s, s.dealerSeat).id,
    discardTop,
  });

  // Decision 2: check for Scit Scat immediately after the deal.
  const dealt31 = activePlayers(s).filter((p) => isScitScat(p.hand));
  if (dealt31.length > 0) {
    ctx.events.push({ type: 'scitScat', playerIds: dealt31.map((p) => p.id), dealt: true });
    endRound(
      ctx,
      'scitScat',
      dealt31.map((p) => p.id),
      true,
    );
  }
}

function drawDiscard(ctx: Ctx, playerId: string): void {
  const seat = requireTurn(ctx.s, playerId, 'awaitingDraw');
  const r = round(ctx.s);
  const card = r.discard.pop();
  if (!card) throw new Error('Discard pile is empty');
  takeCard(ctx, seat, card);
  ctx.events.push({ type: 'drew', playerId, source: 'discard', card });
  declareScitScat(ctx, seat);
}

function drawStock(ctx: Ctx, playerId: string): void {
  const seat = requireTurn(ctx.s, playerId, 'awaitingDraw');
  const r = round(ctx.s);
  if (r.stock.length === 0) {
    // Decision 1: shuffle the discard pile, except its top card, into a new stock.
    const top = r.discard.pop();
    if (!top) throw new Error('Discard pile is empty');
    r.stock = shuffle(r.discard, ctx.rng);
    r.discard = [top];
    ctx.events.push({ type: 'stockReshuffled', cardCount: r.stock.length });
  }
  const card = r.stock.pop();
  if (!card) throw new Error('No cards left to draw');
  takeCard(ctx, seat, card);
  ctx.events.push({ type: 'drew', playerId, source: 'stock' });
  declareScitScat(ctx, seat);
}

function takeCard(ctx: Ctx, seat: number, card: Card): void {
  player(ctx.s, seat).hand.push(card);
  round(ctx.s).drawnCard = card;
  ctx.s.phase = 'awaitingDiscard';
}

/**
 * Decision 26: a card that completes 31 is a Scit Scat at once. The extra card is thrown away for
 * the player, which ends the round.
 */
function declareScitScat(ctx: Ctx, seat: number): void {
  const p = player(ctx.s, seat);
  const extra = scitScatExtra(p.hand);
  if (extra) discard(ctx, p.id, extra);
}

function discard(ctx: Ctx, playerId: string, card: Card): void {
  const seat = requireTurn(ctx.s, playerId, 'awaitingDiscard');
  const p = player(ctx.s, seat);
  const index = p.hand.findIndex((c) => sameCard(c, card));
  if (index === -1) reject('CARD_NOT_IN_HAND', "That card isn't in your hand");

  const [discarded] = p.hand.splice(index, 1);
  if (!discarded) throw new Error('Discard failed');
  const r = round(ctx.s);
  r.discard.push(discarded);
  r.drawnCard = null;
  ctx.s.phase = 'awaitingDraw';
  ctx.events.push({ type: 'discarded', playerId, card: discarded });

  // Decision 3: Scit Scat counts on any turn, including the final lap after a knock.
  if (isScitScat(p.hand)) {
    ctx.events.push({ type: 'scitScat', playerIds: [playerId], dealt: false });
    endRound(ctx, 'scitScat', [playerId], false);
  } else {
    advanceTurn(ctx);
  }
}

function knock(ctx: Ctx, playerId: string): void {
  const seat = requireTurn(ctx.s, playerId, 'awaitingDraw');
  const r = round(ctx.s);
  if (r.knockerSeat !== null) reject('ALREADY_KNOCKED', 'Someone has already knocked this round');
  r.knockerSeat = seat;
  ctx.events.push({ type: 'knocked', playerId });
  advanceTurn(ctx);
}

/**
 * Resign or kick. The player's chips go into the pot and their cards (4 if they had drawn) go to
 * the bottom of the discard pile. Play carries on as if they had stepped away from the table.
 */
function removePlayer(ctx: Ctx, playerId: string, reason: RemovalReason): void {
  const { s } = ctx;
  const seat = activeSeat(s, playerId);
  const p = player(s, seat);

  const chipsToPot = p.chips;
  s.pot += chipsToPot;
  p.chips = 0;
  p.status = reason;
  if (s.round) {
    s.round.discard.unshift(...p.hand);
    if (s.round.currentSeat === seat) s.round.drawnCard = null;
  }
  p.hand = [];
  ctx.events.push({ type: 'playerRemoved', playerId, reason, chipsToPot });

  const remaining = activePlayers(s);
  if (remaining.length === 1 && remaining[0]) {
    finishGame(ctx, remaining[0]);
    return;
  }

  if (s.phase === 'awaitingDeal') {
    if (s.dealerSeat === seat) s.dealerSeat = nextActiveSeat(s, seat);
  } else if (round(s).currentSeat === seat) {
    s.phase = 'awaitingDraw';
    advanceTurn(ctx);
  }
}

function cancel(ctx: Ctx): void {
  const { s } = ctx;
  for (const p of s.players) p.hand = [];
  s.round = null;
  s.phase = 'gameOver';
  s.cancelled = true;
  ctx.events.push({ type: 'gameCancelled' });
}

// --- turn and round flow ---------------------------------------------------------------------

/**
 * Move to the next active player clockwise. If play reaches the knocker's seat (even if the
 * knocker has since left), the round is over.
 */
function advanceTurn(ctx: Ctx): void {
  const r = round(ctx.s);
  const n = ctx.s.players.length;
  for (let step = 1; step <= n; step++) {
    const seat = (r.currentSeat + step) % n;
    if (seat === r.knockerSeat) {
      endRound(ctx, 'knock', [], false);
      return;
    }
    if (player(ctx.s, seat).status === 'active') {
      r.currentSeat = seat;
      return;
    }
  }
  throw new Error('No active player to take the next turn');
}

function endRound(
  ctx: Ctx,
  endReason: RoundResult['endReason'],
  scitScatPlayerIds: string[],
  dealtScitScat: boolean,
): void {
  const { s } = ctx;
  const active = activePlayers(s);
  const hands = active.map((p) => ({
    playerId: p.id,
    hand: [...p.hand],
    score: scoreHand(p.hand),
  }));

  let losers: PlayerState[];
  if (endReason === 'scitScat') {
    losers = active.filter((p) => !scitScatPlayerIds.includes(p.id));
  } else {
    const lowest = Math.min(...hands.map((h) => h.score));
    const lowestIds = new Set(hands.filter((h) => h.score === lowest).map((h) => h.playerId));
    losers = active.filter((p) => lowestIds.has(p.id));
  }

  // A do-over happens when everyone is dealt 31 (no losers), or when the losses would eliminate
  // every remaining player. Nobody pays and nobody is eliminated.
  const survivors = active.filter((p) => !(losers.includes(p) && p.chips === 0));
  const everyoneDealt31 = losers.length === 0;
  const doOver = everyoneDealt31 || survivors.length === 0;

  const paidIds: string[] = [];
  const eliminatedIds: string[] = [];
  if (!doOver) {
    for (const loser of losers) {
      if (loser.chips > 0) {
        loser.chips -= 1;
        s.pot += 1;
        paidIds.push(loser.id);
      } else {
        loser.status = 'eliminated';
        eliminatedIds.push(loser.id);
      }
    }
  }

  const result: RoundResult = {
    roundNumber: s.roundNumber,
    endReason,
    dealtScitScat,
    scitScatPlayerIds,
    hands,
    loserIds: doOver ? [] : losers.map((p) => p.id),
    paidIds,
    eliminatedIds,
    doOver,
  };
  s.lastRound = result;
  for (const p of s.players) p.hand = [];
  s.round = null;
  ctx.events.push({ type: 'roundEnded', result });

  const remaining = activePlayers(s);
  if (remaining.length === 1 && remaining[0]) {
    finishGame(ctx, remaining[0]);
    return;
  }

  s.phase = 'awaitingDeal';
  // The deal passes to the next active player clockwise after every round, do-overs included
  // (decisions 6, 14 and 22).
  s.dealerSeat = nextActiveSeat(s, s.dealerSeat);
}

function finishGame(ctx: Ctx, winner: PlayerState): void {
  const { s } = ctx;
  const potWon = s.pot;
  winner.chips += potWon;
  s.pot = 0;
  for (const p of s.players) p.hand = [];
  s.round = null;
  s.phase = 'gameOver';
  s.winnerId = winner.id;
  ctx.events.push({ type: 'gameOver', winnerId: winner.id, potWon });
}

/**
 * Test and simulation hook: perform the dealer's deal using a known deck (top card = last
 * element) instead of a shuffled one. Same validation as a normal `deal` action.
 */
export function dealWithDeck(state: GameState, deck: readonly Card[], rng: Rng): ApplyResult {
  if (state.phase !== 'awaitingDeal') return fail('WRONG_PHASE', 'A round is already in progress');
  const ctx: Ctx = { s: structuredClone(state), rng, events: [] };
  dealRound(ctx, deck);
  ctx.s.version += 1;
  return { ok: true, state: ctx.s, events: ctx.events };
}
