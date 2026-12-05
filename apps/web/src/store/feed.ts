import { describeEvent, type GameEvent, type RevealedHand } from '@scit-scat/engine';
import type { TableState } from '@scit-scat/protocol';

export type FeedTone = 'move' | 'knock' | 'scitScat' | 'round' | 'info';

export interface FeedEntry {
  id: number;
  text: string;
  tone: FeedTone;
}

/** A Scit Scat to announce full-screen to everyone. */
export interface Announcement {
  id: number;
  playerNames: string[];
  hands: RevealedHand[];
  dealt: boolean;
  /** True when everyone was dealt 31, so nobody pays. */
  doOver: boolean;
}

export const MAX_FEED = 60;

/** Remember every name we've seen, so events can be described even after someone leaves. */
export function rememberNames(names: Map<string, string>, state: TableState | null): void {
  if (!state) return;
  for (const m of state.members) names.set(m.id, m.name);
  for (const p of state.game?.players ?? []) names.set(p.id, p.name);
}

function toneOf(event: GameEvent): FeedTone {
  switch (event.type) {
    case 'drew':
    case 'discarded':
      return 'move';
    case 'knocked':
      return 'knock';
    case 'scitScat':
      return 'scitScat';
    case 'roundEnded':
    case 'gameOver':
      return 'round';
    default:
      return 'info';
  }
}

/** Turn public game events into action-feed lines. */
export function feedEntries(
  events: GameEvent[],
  nameOf: (id: string) => string,
  firstId: number,
): FeedEntry[] {
  return events.map((event, i) => ({
    id: firstId + i,
    text: describeEvent(event, nameOf),
    tone: toneOf(event),
  }));
}

/** If these events end a round with Scit Scat, describe it for the full-screen announcement. */
export function announcementFrom(
  events: GameEvent[],
  nameOf: (id: string) => string,
  id: number,
): Announcement | null {
  for (const event of events) {
    if (event.type !== 'roundEnded') continue;
    const r = event.result;
    if (r.endReason !== 'scitScat') continue;
    return {
      id,
      playerNames: r.scitScatPlayerIds.map(nameOf),
      hands: r.hands.filter((h) => r.scitScatPlayerIds.includes(h.playerId)),
      dealt: r.dealtScitScat,
      doOver: r.doOver,
    };
  }
  return null;
}
