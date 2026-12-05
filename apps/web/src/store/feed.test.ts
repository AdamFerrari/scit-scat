import { describe, expect, it } from 'vitest';
import type { GameEvent, RoundResult } from '@scit-scat/engine';
import type { TableState } from '@scit-scat/protocol';
import { announcementFrom, feedEntries, rememberNames } from './feed.ts';

const names: Record<string, string> = { a: 'Ann', b: 'Bob' };
const nameOf = (id: string) => names[id] ?? 'Someone';

const result = (overrides: Partial<RoundResult>): RoundResult => ({
  roundNumber: 2,
  endReason: 'knock',
  dealtScitScat: false,
  scitScatPlayerIds: [],
  hands: [
    {
      playerId: 'a',
      hand: [
        { rank: 'A', suit: 'H' },
        { rank: 'K', suit: 'H' },
        { rank: 'Q', suit: 'H' },
      ],
      score: 31,
    },
    {
      playerId: 'b',
      hand: [
        { rank: '2', suit: 'S' },
        { rank: '3', suit: 'D' },
        { rank: '4', suit: 'C' },
      ],
      score: 4,
    },
  ],
  loserIds: ['b'],
  paidIds: ['b'],
  eliminatedIds: [],
  doOver: false,
  ...overrides,
});

describe('feedEntries', () => {
  it('describes events with player names and a tone for styling', () => {
    const events: GameEvent[] = [
      { type: 'drew', playerId: 'a', source: 'stock' },
      { type: 'discarded', playerId: 'a', card: { rank: '9', suit: 'C' } },
      { type: 'knocked', playerId: 'b' },
    ];
    expect(feedEntries(events, nameOf, 10)).toEqual([
      { id: 10, text: 'Ann took the top unplayed card', tone: 'move' },
      { id: 11, text: 'Ann discarded 9♣', tone: 'move' },
      { id: 12, text: 'Bob knocked!', tone: 'knock' },
    ]);
  });
});

describe('announcementFrom', () => {
  it('announces a Scit Scat with only the winning hand', () => {
    const events: GameEvent[] = [
      { type: 'scitScat', playerIds: ['a'], dealt: false },
      { type: 'roundEnded', result: result({ endReason: 'scitScat', scitScatPlayerIds: ['a'] }) },
    ];
    const announcement = announcementFrom(events, nameOf, 1);
    expect(announcement).toMatchObject({ playerNames: ['Ann'], dealt: false, doOver: false });
    expect(announcement?.hands.map((h) => h.playerId)).toEqual(['a']);
  });

  it('says nothing for an ordinary knock', () => {
    expect(announcementFrom([{ type: 'roundEnded', result: result({}) }], nameOf, 1)).toBeNull();
  });
});

describe('rememberNames', () => {
  it('collects names from members and from game players who have left', () => {
    const map = new Map<string, string>();
    rememberNames(map, {
      members: [{ id: 'a', name: 'Ann', connected: true }],
      game: { players: [{ id: 'z', name: 'Zed' }] },
    } as unknown as TableState);
    expect(Object.fromEntries(map)).toEqual({ a: 'Ann', z: 'Zed' });
  });
});
