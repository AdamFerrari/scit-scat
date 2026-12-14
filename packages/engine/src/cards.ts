export const SUITS = ['S', 'H', 'D', 'C'] as const;
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;

export type Suit = (typeof SUITS)[number];
export type Rank = (typeof RANKS)[number];

export interface Card {
  readonly rank: Rank;
  readonly suit: Suit;
}

export const SCIT_SCAT_SCORE = 31;

const SUIT_SYMBOLS: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };

/** A fresh, ordered 52-card deck. */
export function createDeck(): Card[] {
  return SUITS.flatMap((suit) => RANKS.map((rank) => ({ rank, suit })));
}

/** Ace is always 11, picture cards are 10, number cards are their face value. */
export function cardValue(card: Card): number {
  switch (card.rank) {
    case 'A':
      return 11;
    case 'J':
    case 'Q':
    case 'K':
      return 10;
    default:
      return Number(card.rank);
  }
}

/** A hand scores the highest total of card values within a single suit. */
export function scoreHand(hand: readonly Card[]): number {
  const totals: Record<Suit, number> = { S: 0, H: 0, D: 0, C: 0 };
  for (const card of hand) totals[card.suit] += cardValue(card);
  return Math.max(...Object.values(totals));
}

export function isScitScat(hand: readonly Card[]): boolean {
  return hand.length === 3 && scoreHand(hand) === SCIT_SCAT_SCORE;
}

/**
 * For a 4-card hand holding a Scit Scat: the card to throw away to leave the 31. If there's a
 * choice (an Ace and three ten-point cards of one suit), it's the lowest, in the order 10, J, Q, K.
 * Null if no three of the cards make 31.
 */
export function scitScatExtra(hand: readonly Card[]): Card | null {
  const extras = hand.filter((card) => isScitScat(hand.filter((c) => c !== card)));
  extras.sort((a, b) => RANKS.indexOf(a.rank) - RANKS.indexOf(b.rank));
  return extras[0] ?? null;
}

/**
 * A hand in the order people like to hold it: the best suit first, then the others by their
 * score, and each suit high to low (picture cards K, Q, J, then 10). Suits that tie keep the order
 * of SUITS. Returns a new array.
 */
export function sortHand(hand: readonly Card[]): Card[] {
  const totals: Record<Suit, number> = { S: 0, H: 0, D: 0, C: 0 };
  for (const card of hand) totals[card.suit] += cardValue(card);
  const suitOrder = (s: Suit) => -totals[s] * SUITS.length + SUITS.indexOf(s);
  const rankOrder = (c: Card) => -(cardValue(c) * RANKS.length + RANKS.indexOf(c.rank));
  return [...hand].sort(
    (a, b) => suitOrder(a.suit) - suitOrder(b.suit) || rankOrder(a) - rankOrder(b),
  );
}

export function sameCard(a: Card, b: Card): boolean {
  return a.rank === b.rank && a.suit === b.suit;
}

/** Compact id such as "AS" or "10H". Unique within a deck. */
export function cardId(card: Card): string {
  return `${card.rank}${card.suit}`;
}

/** Human-readable form such as "A♠" or "10♥", for logs and the action feed. */
export function formatCard(card: Card): string {
  return `${card.rank}${SUIT_SYMBOLS[card.suit]}`;
}

/** Parse a card id such as "AS", "10h" or "QD". Throws on invalid input. */
export function parseCard(text: string): Card {
  const upper = text.trim().toUpperCase();
  const rank = upper.slice(0, -1);
  const suit = upper.slice(-1);
  if (
    !(RANKS as readonly string[]).includes(rank) ||
    !(SUITS as readonly string[]).includes(suit)
  ) {
    throw new Error(`Invalid card: "${text}"`);
  }
  return { rank: rank as Rank, suit: suit as Suit };
}

/** Parse a space-separated list of card ids, e.g. "AS KS 10H". */
export function parseCards(text: string): Card[] {
  return text.trim() === '' ? [] : text.trim().split(/\s+/).map(parseCard);
}
