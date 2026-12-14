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
  /**
   * How many laps of the table it remembers, from 1 to 3. A lap is a turn each. Cards thrown away
   * or taken before that are forgotten, as most people would.
   */
  memory: number;
  /**
   * From 0 (careful) to 1 (careless): how often it misjudges which card to take or throw away, and
   * when to knock. Small misjudgements are common and big ones rare, as with people.
   */
  carelessness: number;
}

/** The fewest and most laps a bot remembers. */
export const MEMORY = { fewest: 1, most: 3 };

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

/**
 * How careless bots go wrong, in points: the most a hand's worth can be misjudged by, and the most
 * the knock target can be off by, for the most careless bot. Tuned with the simulator.
 */
export const MISTAKES = {
  judgement: 6,
  knocking: 6,
};

/** How much more than its score a Scit Scat is worth, as everyone else pays. */
const SCIT_SCAT_BONUS = 5;

/** A random error of up to `size` either way, more often small than large. */
function slip(size: number, rng: Rng): number {
  return size * (rng() + rng() - 1);
}

/** Cards this close in worth are as good as each other, so throw the one that helps others least. */
const CLOSE_ENOUGH = 0.25;

const isTen = (card: Card) => cardValue(card) === 10;

/** What a player remembers of the round so far. */
export interface RoundMemory {
  /** The discards whose whereabouts are remembered, top card last. */
  pile: Card[];
  /** Cards that other players were seen taking from the discards, and still hold. */
  taken: Map<string, Card[]>;
  /** Cards that could be in the unplayed pile, or in someone's hand, as far as it knows. */
  unseen: Card[];
  /** How many turns this bot has finished this round. */
  turns: number;
}

/** A card and the turn of the round (counting everyone's, from 1) when it was seen. */
interface Seen {
  card: Card;
  turn: number;
}

/**
 * Work out what's known from the bot's view and the public events (earlier rounds are ignored).
 * Only what happened in the last `laps` laps of the table is remembered, apart from what's in
 * view: the bot's own cards and the top discard.
 */
export function remember(
  view: GameView,
  events: readonly GameEvent[],
  laps = Infinity,
): RoundMemory {
  const me = view.you?.id;
  let pile: Seen[] = [];
  let taken = new Map<string, Seen[]>();
  let turn = 0; // turns finished by anyone
  let turns = 0; // turns finished by this bot
  const without = (list: Seen[], card: Card) => list.filter((s) => !sameCard(s.card, card));

  for (const event of events) {
    switch (event.type) {
      case 'dealt':
        pile = [{ card: event.discardTop, turn: 0 }];
        taken = new Map();
        turn = 0;
        turns = 0;
        break;
      case 'drew':
        if (event.source === 'discard') {
          pile = without(pile, event.card);
          const seen = { card: event.card, turn: turn + 1 };
          taken.set(event.playerId, [...(taken.get(event.playerId) ?? []), seen]);
        }
        break;
      case 'discarded':
        turn += 1;
        taken.set(event.playerId, without(taken.get(event.playerId) ?? [], event.card));
        pile = [...pile, { card: event.card, turn }];
        if (event.playerId === me) turns += 1;
        break;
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

  // Forget what happened before the last few laps.
  const seated = view.players.filter((p) => p.status === 'active').length;
  const since = turn - laps * seated;
  const recalled = (list: Seen[]) => list.filter((s) => s.turn > since).map((s) => s.card);
  let cards = recalled(pile);
  const top = view.discardTop;
  if (top && !cards.some((c) => sameCard(c, top))) cards = [...cards, top];
  const held = new Map([...taken].map(([id, list]) => [id, recalled(list)] as const));

  const known = new Set(
    [...(view.you?.hand ?? []), ...cards, ...[...held.values()].flat()].map(cardId),
  );
  return {
    pile: cards,
    taken: held,
    unseen: createDeck().filter((c) => !known.has(cardId(c))),
    turns,
  };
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
  if (score === SCIT_SCAT_SCORE) return score + SCIT_SCAT_BONUS; // everyone else pays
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
function chooseDiscard(
  view: GameView,
  memory: RoundMemory,
  { carelessness }: Personality,
  rng: Rng,
): Card | null {
  const you = view.you;
  if (!you) return null;
  const options = discards(you.hand, memory, view.knockerId !== null)
    .map((o) => ({ ...o, worth: o.worth + slip(MISTAKES.judgement * carelessness, rng) }))
    .sort((a, b) => b.worth - a.worth);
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

  const memory = remember(view, events, personality.memory);
  if (you.legalActions.includes('discard')) {
    const card = chooseDiscard(view, memory, personality, rng);
    return card && { type: 'discard', playerId, card };
  }
  if (!you.legalActions.includes('drawStock')) return null;

  if (you.legalActions.includes('knock')) {
    // Never above the highest target, so that every round still ends.
    const target = Math.min(
      KNOCKING.highest,
      knockTarget(view, memory, personality) +
        slip(MISTAKES.knocking * personality.carelessness, rng),
    );
    if (rng() < knockChance(you.score, target)) return { type: 'knock', playerId };
  }

  // Compare the discard, which is known, with the average over every card that could be drawn.
  const top = view.discardTop;
  if (!top) return { type: 'drawStock', playerId };
  const lastTurn = view.knockerId !== null;
  const withCard = (card: Card) => bestWorth([...you.hand, card], memory, lastTurn);
  // When the unplayed pile is empty, it's the discards under the top one that get reshuffled. If
  // the bot has forgotten some of them, they're among the cards it hasn't seen.
  const below = memory.pile.filter((c) => !sameCard(c, top));
  const possible =
    view.stockCount > 0
      ? memory.unseen
      : below.length === view.discardCount - 1
        ? below
        : [...below, ...memory.unseen];
  const average = possible.reduce((sum, c) => sum + withCard(c), 0) / possible.length;
  const visible = withCard(top);
  // Nobody misses a 31 in plain sight.
  if (visible >= SCIT_SCAT_SCORE + SCIT_SCAT_BONUS) return { type: 'drawDiscard', playerId };
  const misjudged = visible + slip(MISTAKES.judgement * personality.carelessness, rng);
  return { type: misjudged > average ? 'drawDiscard' : 'drawStock', playerId };
}

/**
 * Personalities for a table's bots: random, with boldness spread out so they aren't all alike, and
 * a memory of 1 to 3 laps and a level of carelessness each.
 */
export function createPersonalities(count: number, rng: Rng): Personality[] {
  const spread = Array.from({ length: count }, (_, i) => ({
    boldness: (i + rng()) / count,
    memory: MEMORY.fewest + Math.floor(rng() * (MEMORY.most - MEMORY.fewest + 1)),
    carelessness: rng(),
  }));
  return shuffle(spread, rng);
}
