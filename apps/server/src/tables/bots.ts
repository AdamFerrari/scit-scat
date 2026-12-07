import { createPersonalities, type Personality, type Rng, shuffle } from '@scit-scat/engine';

/** What's saved about a bot. Its name is in the saved game, like everyone's. */
export interface SavedBot extends Personality {
  id: string;
}

/** An automated opponent in a single-player game. */
export interface Bot extends SavedBot {
  name: string;
}

const NAMES = [
  'Biscuit',
  'Bongo',
  'Button',
  'Clover',
  'Doodle',
  'Figgy',
  'Gizmo',
  'Jellybean',
  'Mabel',
  'Maple',
  'Mochi',
  'Noodle',
  'Olive',
  'Peanut',
  'Pepper',
  'Pickle',
  'Pip',
  'Sprocket',
  'Tofu',
  'Truffle',
  'Waffles',
  'Widget',
  'Ziggy',
  'Zuzu',
];

/** Opponents with different names (none the same as the player's) and a spread of personalities. */
export function createBots(count: number, playerName: string, rng: Rng): Bot[] {
  const free = NAMES.filter((n) => n.toLowerCase() !== playerName.toLowerCase());
  const names = shuffle(free, rng);
  return createPersonalities(count, rng).map((personality, i) => ({
    ...personality,
    id: `bot-${i + 1}`,
    name: names[i] ?? `Bot ${i + 1}`,
  }));
}
