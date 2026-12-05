import { describe, expect, it } from 'vitest';
import {
  cardId,
  cardValue,
  createDeck,
  formatCard,
  isScitScat,
  parseCard,
  parseCards,
  scoreHand,
} from './cards.ts';

describe('deck', () => {
  it('has 52 unique cards', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(52);
    expect(new Set(deck.map(cardId)).size).toBe(52);
  });
});

describe('card values (rules: picture cards 10, Ace always 11, numbers face value)', () => {
  it.each([
    ['AS', 11],
    ['KH', 10],
    ['QD', 10],
    ['JC', 10],
    ['10S', 10],
    ['9H', 9],
    ['2D', 2],
  ])('%s is worth %i', (card, value) => {
    expect(cardValue(parseCard(card))).toBe(value);
  });
});

describe('scoreHand (maximum sum within a single suit)', () => {
  it('rules example: 10♥ 2♥ A♦ scores 12, because hearts beat the 11 in diamonds', () => {
    expect(scoreHand(parseCards('10H 2H AD'))).toBe(12);
  });

  it('only adds cards of the same suit', () => {
    expect(scoreHand(parseCards('KS QH JD'))).toBe(10);
    expect(scoreHand(parseCards('2S 3H 4D'))).toBe(4);
  });

  it('adds all three cards when they share a suit', () => {
    expect(scoreHand(parseCards('9C 8C 7C'))).toBe(24);
  });

  it('scores a 4-card hand by its best suit', () => {
    expect(scoreHand(parseCards('AS KS 5H 9H'))).toBe(21);
  });

  it('caps at 31: Ace plus two ten-value cards of one suit', () => {
    expect(scoreHand(parseCards('AH KH QH'))).toBe(31);
    expect(scoreHand(parseCards('AD 10D JD'))).toBe(31);
  });
});

describe('isScitScat', () => {
  it('is true only for a 3-card hand scoring 31', () => {
    expect(isScitScat(parseCards('AS KS 10S'))).toBe(true);
    expect(isScitScat(parseCards('AS KS 9S'))).toBe(false);
    expect(isScitScat(parseCards('AS KS 10H'))).toBe(false);
  });
});

describe('parsing and formatting', () => {
  it('round-trips ids', () => {
    for (const card of createDeck()) expect(parseCard(cardId(card))).toEqual(card);
  });

  it('accepts lower case and formats with suit symbols', () => {
    expect(formatCard(parseCard('10h'))).toBe('10♥');
    expect(formatCard(parseCard('as'))).toBe('A♠');
  });

  it('rejects invalid cards', () => {
    expect(() => parseCard('1S')).toThrow();
    expect(() => parseCard('AX')).toThrow();
    expect(() => parseCard('')).toThrow();
  });
});
