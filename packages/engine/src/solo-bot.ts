import {
  type Card,
  cardId,
  cardValue,
  createDeck,
  sameCard,
  SCIT_SCAT_SCORE,
  scoreHand,
  type Suit,
  SUITS,
} from './cards.ts';
import { type Rng, shuffle } from './rng.ts';
import type { Action, GameEvent } from './types.ts';
import type { GameView } from './views.ts';

// The opponents in single-player games (docs/wave3-plan.md, S1).
//
// They can't cheat: nothing here is given the GameState. A bot decides from its own GameView (what
// a person in its seat would be sent) and the public events, which everyone sees.

/** What sets one bot apart from another. Chosen when the game starts and never shown to players. */
export interface Personality {
  /** From 0 (patient: builds a high score first) to 1 (bold: knocks early). */
  boldness: number;
}

/**
 * How a bot decides whether to knock. It has a target score, and each of these moves it, in points.
 * Tuned with the simulator (`pnpm --filter @scit-scat/engine sim --strategy solo`).
 */
export const KNOCKING = {
  /** The target on the bot's first turn of a round, against one opponent. */
  firstTurn: 20,
  /** How far the target climbs over a long round, as everyone's hands improve… */
  climb: 8,
  /** …and how much of that climb is still to come after each turn. */
  climbLeft: 0.75,
  /** Down, for each opponent after the first: only the lowest hand loses. */
  perExtraOpponent: 0.4,
  /** Up, for each high card an opponent has taken from the discards and kept. */
  opponentHighCard: 0.8,
  /** Up, for an opponent known to hold an Ace and a ten of its suit: at least 21. */
  opponentAceAndTen: 2.5,
  /** Down, for an opponent who took an Ace and is probably chasing 31. */
  opponentChasing: 0.8,
  /** The most that opponents' cards can move the target, either way. */
  opponentsLimit: 3,
  /** Up, at most, when the bot itself could make 31 with one more card. */
  ownAceAndTen: 3,
  /** Up, at most, when the bot has an Ace but no ten of its suit yet. */
  ownAce: 1,
  /** The boldest bot's target is this much lower, and the most patient bot's this much higher. */
  personality: 2.5,
  /** The target never goes above this, so that every round ends. */
  highest: 29,
  /** How gradually the chance of knocking rises around the target. Smaller is more predictable. */
  softness: 0.8,
};

/** Cards this close in worth are as good as each other, so throw the one that helps others least. */
const CLOSE_ENOUGH = 0.25;

const isTen = (card: Card) => cardValue(card) === 10;

/** What an attentive player remembers of the round so far. */
export interface RoundMemory {
  /** The discards whose whereabouts are known, top card last. */
  pile: Card[];
  /** Cards that other players took from the discards and still hold. */
  taken: Map<string, Card[]>;
  /** Cards that could be in the unplayed pile, or in someone's hand. */
  unseen: Card[];
  /** How many turns this bot has finished this round. */
  turns: number;
}

/** Work out what's known from the bot's view and the public events (earlier rounds are ignored). */
export function remember(view: GameView, events: readonly GameEvent[]): RoundMemory {
  const me = view.you?.id;
  let pile: Card[] = [];
  let taken = new Map<string, Card[]>();
  let turns = 0;

  for (const event of events) {
    switch (event.type) {
      case 'dealt':
        pile = [event.discardTop];
        taken = new Map();
        turns = 0;
        break;
      case 'drew':
        if (event.source === 'discard') {
          pile = pile.filter((c) => !sameCard(c, event.card));
          taken.set(event.playerId, [...(taken.get(event.playerId) ?? []), event.card]);
        }
        break;
      case 'discarded': {
        const kept = taken.get(event.playerId) ?? [];
        taken.set(
          event.playerId,
          kept.filter((c) => !sameCard(c, event.card)),
        );
        pile = [...pile, event.card];
        if (event.playerId === me) turns += 1;
        break;
      }
      case 'stockReshuffled':
        pile = pile.slice(-1); // the rest are face down again, in an unknown order
        break;
      case 'playerRemoved':
        pile = [...(taken.get(event.playerId) ?? []), ...pile];
        taken.delete(event.playerId);
        break;
    }
  }
  if (me) taken.delete(me);

  const top = view.discardTop;
  if (top && !pile.some((c) => sameCard(c, top))) pile = [...pile, top];
  const known = new Set(
    [...(view.you?.hand ?? []), ...pile, ...[...taken.values()].flat()].map(cardId),
  );
  return { pile, taken, unseen: createDeck().filter((c) => !known.has(cardId(c))), turns };
}

/** How many ten-point cards of a suit might still turn up (0–4). */
function tensLeft(suit: Suit, memory: RoundMemory): number {
  return memory.unseen.filter((c) => c.suit === suit && isTen(c)).length;
}

/** A hand's chance of becoming 31: how much to hope for it, with and without a ten so far (0–1). */
function hopeOf31(
  hand: readonly Card[],
  memory: RoundMemory,
): { withTen: number; aceOnly: number } {
  const hope = { withTen: 0, aceOnly: 0 };
  for (const suit of SUITS) {
    const cards = hand.filter((c) => c.suit === suit);
    if (!cards.some((c) => c.rank === 'A')) continue;
    const left = tensLeft(suit, memory);
    if (cards.some(isTen)) hope.withTen = Math.max(hope.withTen, Math.min(1, left / 3));
    else hope.aceOnly = Math.max(hope.aceOnly, (left * (left - 1)) / 12);
  }
  return hope;
}

/** What three cards are worth: mostly their score, plus a little for what they could become. */
function worth(hand: readonly Card[], memory: RoundMemory, lastTurn: boolean): number {
  const score = scoreHand(hand);
  if (score === SCIT_SCAT_SCORE) return score + 5; // everyone else pays
  if (lastTurn) return score;
  const hope = hopeOf31(hand, memory);
  const spare = hand.reduce((sum, c) => sum + cardValue(c), 0) - score;
  return score + 2 * hope.withTen + 0.7 * hope.aceOnly + 0.03 * spare;
}

/** Each way to throw away one of four cards, best first. */
function discards(
  hand: readonly Card[],
  memory: RoundMemory,
  lastTurn: boolean,
): { card: Card; worth: number }[] {
  return hand
    .map((card) => ({
      card,
      worth: worth(
        hand.filter((c) => c !== card),
        memory,
        lastTurn,
      ),
    }))
    .sort((a, b) => b.worth - a.worth);
}

function bestWorth(hand: readonly Card[], memory: RoundMemory, lastTurn: boolean): number {
  return Math.max(...discards(hand, memory, lastTurn).map((d) => d.worth));
}

/** How the cards opponents have been seen taking move the target. */
function readOpponents(opponentIds: readonly string[], memory: RoundMemory): number {
  let total = 0;
  for (const id of opponentIds) {
    const cards = memory.taken.get(id) ?? [];
    for (const suit of SUITS) {
      const tens = cards.filter((c) => c.suit === suit && isTen(c)).length;
      const ace = cards.some((c) => c.suit === suit && c.rank === 'A');
      if (ace && tens > 0) {
        total += KNOCKING.opponentAceAndTen;
      } else if (ace) {
        // Probably chasing 31 while most of the suit's tens are unseen; after that, a high card.
        const left = tensLeft(suit, memory);
        total +=
          left > 2 ? -KNOCKING.opponentChasing * ((left - 2) / 2) : KNOCKING.opponentHighCard;
      } else {
        total += tens * KNOCKING.opponentHighCard;
      }
    }
  }
  return Math.max(-KNOCKING.opponentsLimit, Math.min(KNOCKING.opponentsLimit, total));
}

/** The score the bot would like before it knocks. */
export function knockTarget(
  view: GameView,
  memory: RoundMemory,
  { boldness }: Personality,
): number {
  const opponentIds = view.players
    .filter((p) => p.status === 'active' && p.id !== view.you?.id)
    .map((p) => p.id);
  const hope = hopeOf31(view.you?.hand ?? [], memory);
  const target =
    KNOCKING.firstTurn +
    KNOCKING.climb * (1 - KNOCKING.climbLeft ** memory.turns) -
    KNOCKING.perExtraOpponent * (opponentIds.length - 1) +
    readOpponents(opponentIds, memory) +
    Math.max(KNOCKING.ownAceAndTen * hope.withTen, KNOCKING.ownAce * hope.aceOnly) +
    KNOCKING.personality * (1 - 2 * boldness);
  return Math.min(KNOCKING.highest, target);
}

/** The chance of knocking with this score: a half at the target, rising steeply above it. */
export function knockChance(score: number, target: number): number {
  return 1 / (1 + Math.exp((target - score) / KNOCKING.softness));
}

/** Throw away the least useful card; if it's close, the one the next player wants least. */
function chooseDiscard(view: GameView, memory: RoundMemory): Card | null {
  const you = view.you;
  if (!you) return null;
  const options = discards(you.hand, memory, view.knockerId !== null);
  const best = options[0];
  if (!best) return null;

  const n = view.players.length;
  const next = Array.from({ length: n - 1 }, (_, i) => view.players[(you.seat + 1 + i) % n]).find(
    (p) => p?.status === 'active',
  );
  const collected = (next && memory.taken.get(next.id)) ?? [];
  const helps = (card: Card) => (collected.some((c) => c.suit === card.suit) ? cardValue(card) : 0);
  return options
    .filter((o) => best.worth - o.worth <= CLOSE_ENOUGH)
    .reduce((a, b) => (helps(b.card) < helps(a.card) ? b : a)).card;
}

/**
 * Choose a bot's next move, or null if it isn't its turn. `events` are the public events so far;
 * only those since the last deal matter.
 */
export function chooseMove(
  view: GameView,
  events: readonly GameEvent[],
  personality: Personality,
  rng: Rng,
): Action | null {
  const you = view.you;
  if (!you) return null;
  const playerId = you.id;
  if (you.legalActions.includes('deal')) return { type: 'deal', playerId };

  const memory = remember(view, events);
  if (you.legalActions.includes('discard')) {
    const card = chooseDiscard(view, memory);
    return card && { type: 'discard', playerId, card };
  }
  if (!you.legalActions.includes('drawStock')) return null;

  if (you.legalActions.includes('knock')) {
    const target = knockTarget(view, memory, personality);
    if (rng() < knockChance(you.score, target)) return { type: 'knock', playerId };
  }

  // Compare the discard, which is known, with the average over every card that could be drawn.
  const top = view.discardTop;
  if (!top) return { type: 'drawStock', playerId };
  const lastTurn = view.knockerId !== null;
  const withCard = (card: Card) => bestWorth([...you.hand, card], memory, lastTurn);
  // When the unplayed pile is empty, it's the discards under the top one that get reshuffled.
  const possible =
    view.stockCount > 0 ? memory.unseen : memory.pile.filter((c) => !sameCard(c, top));
  const average = possible.reduce((sum, c) => sum + withCard(c), 0) / possible.length;
  return { type: withCard(top) > average ? 'drawDiscard' : 'drawStock', playerId };
}

/** Personalities for a table's bots: random, but spread out so they aren't all alike. */
export function createPersonalities(count: number, rng: Rng): Personality[] {
  const spread = Array.from({ length: count }, (_, i) => ({ boldness: (i + rng()) / count }));
  return shuffle(spread, rng);
}
