import { type Bot, greedyBot, randomBot } from '../bots.ts';
import { scoreHand } from '../cards.ts';
import { apply, createGame } from '../game.ts';
import { checkInvariants } from '../invariants.ts';
import { type Rng, seededRng } from '../rng.ts';
import { chooseMove, createPersonalities, type Personality } from '../solo-bot.ts';
import type { GameEvent, GameState, RemovalReason } from '../types.ts';
import { viewFor } from '../views.ts';

/**
 * `mixed` alternates greedy and random bots. `solo` is the single-player opponents, on their own or
 * alternating with another kind.
 */
export const STRATEGIES = [
  'random',
  'greedy',
  'mixed',
  'solo',
  'solo-greedy',
  'solo-random',
] as const;
export type Strategy = (typeof STRATEGIES)[number];

export interface Knock {
  playerId: string;
  score: number;
  /** Which of the knocker's turns this round it was, from 1. */
  turn: number;
  /** The knocker ended up with the lowest hand, or someone else made 31. */
  lost: boolean;
}

export interface SimulationOptions {
  seed: number;
  playerCount: number;
  strategy?: Strategy;
  /** Chance, before each action, that a random active player resigns or is kicked. */
  removeChance?: number;
  /** Give up (and report) if the game hasn't ended after this many actions. */
  maxSteps?: number;
  /** Check invariants after every action and throw on the first violation. */
  checkInvariants?: boolean;
  onEvent?: (event: GameEvent, state: GameState) => void;
}

export interface SimulationResult {
  seed: number;
  state: GameState;
  steps: number;
  rounds: number;
  scitScats: number;
  dealtScitScats: number;
  doOvers: number;
  reshuffles: number;
  removals: number;
  knocks: Knock[];
  /** The personalities of the players that are solo bots. */
  personalities: Map<string, Personality>;
}

export class InvariantViolation extends Error {
  readonly seed: number;
  readonly step: number;
  readonly problems: string[];
  constructor(seed: number, step: number, problems: string[]) {
    super(`seed ${seed}, step ${step}: ${problems.join('; ')}`);
    this.seed = seed;
    this.step = step;
    this.problems = problems;
  }
}

/** Play one complete game with bots. Deterministic for a given seed and options. */
export function simulateGame(options: SimulationOptions): SimulationResult {
  const {
    seed,
    playerCount,
    strategy = 'mixed',
    removeChance = 0,
    maxSteps = 100_000,
    checkInvariants: check = true,
    onEvent,
  } = options;
  const rng: Rng = seededRng(seed);

  const players = Array.from({ length: playerCount }, (_, i) => ({
    id: `p${i + 1}`,
    name: `P${i + 1}`,
  }));
  // Only solo bots draw personalities, so the other strategies' games stay as they were.
  const solo = strategy.startsWith('solo')
    ? players.filter((_, i) => strategy === 'solo' || i % 2 === 0)
    : [];
  const drawn = solo.length > 0 ? createPersonalities(solo.length, rng) : [];
  const personalities = new Map(
    solo.map((p, i) => [p.id, drawn[i] ?? { boldness: 0.5, memory: 3, carelessness: 0 }] as const),
  );
  /** Public events since the last deal: all that a solo bot knows beyond its own view. */
  let roundEvents: GameEvent[] = [];
  const bots = new Map<string, Bot>(
    players.map((p, i) => {
      const personality = personalities.get(p.id);
      if (personality) {
        return [p.id, (state, r) => chooseMove(viewFor(state, p.id), roundEvents, personality, r)];
      }
      const random =
        strategy === 'random' ||
        strategy === 'solo-random' ||
        (strategy === 'mixed' && i % 2 === 1);
      return [p.id, random ? randomBot() : greedyBot(20 + Math.floor(rng() * 10))];
    }),
  );

  const result: SimulationResult = {
    seed,
    state: createGame(players, rng).state,
    steps: 0,
    rounds: 0,
    scitScats: 0,
    dealtScitScats: 0,
    doOvers: 0,
    reshuffles: 0,
    removals: 0,
    knocks: [],
    personalities,
  };
  let knock: Knock | null = null;

  const record = (events: GameEvent[], state: GameState): void => {
    for (const event of events) {
      if (event.type === 'dealt') {
        roundEvents = [];
        knock = null;
      }
      roundEvents.push(event);
      if (event.type === 'knocked') {
        const { playerId } = event;
        knock = {
          playerId,
          score: scoreHand(result.state.players.find((p) => p.id === playerId)?.hand ?? []),
          turn:
            1 + roundEvents.filter((e) => e.type === 'discarded' && e.playerId === playerId).length,
          lost: false,
        };
      }
      if (event.type === 'roundEnded' && knock) {
        result.knocks.push({ ...knock, lost: event.result.loserIds.includes(knock.playerId) });
      }
      if (event.type === 'roundEnded') {
        result.rounds += 1;
        if (event.result.doOver) result.doOvers += 1;
      }
      if (event.type === 'scitScat') {
        result.scitScats += 1;
        if (event.dealt) result.dealtScitScats += 1;
      }
      if (event.type === 'stockReshuffled') result.reshuffles += 1;
      if (event.type === 'playerRemoved') result.removals += 1;
      onEvent?.(event, state);
    }
  };

  while (result.state.phase !== 'gameOver') {
    if (result.steps >= maxSteps) {
      throw new Error(`seed ${seed}: game did not finish within ${maxSteps} steps`);
    }
    result.steps += 1;

    let action;
    const active = result.state.players.filter((p) => p.status === 'active');
    if (removeChance > 0 && rng() < removeChance) {
      const victim = active[Math.floor(rng() * active.length)];
      const reason: RemovalReason = rng() < 0.5 ? 'resigned' : 'kicked';
      action = victim ? { type: 'removePlayer' as const, playerId: victim.id, reason } : null;
    } else {
      const seat =
        result.state.phase === 'awaitingDeal'
          ? result.state.dealerSeat
          : (result.state.round?.currentSeat ?? -1);
      const id = result.state.players[seat]?.id ?? '';
      action = bots.get(id)?.(result.state, rng) ?? null;
    }
    if (!action) throw new Error(`seed ${seed}: no action available at step ${result.steps}`);

    const outcome = apply(result.state, action, rng);
    if (!outcome.ok) {
      throw new Error(
        `seed ${seed}: bot made an illegal move at step ${result.steps}: ${outcome.error.message}`,
      );
    }
    record(outcome.events, outcome.state); // before moving on, so a knocker's hand is still there
    result.state = outcome.state;

    if (check) {
      const problems = checkInvariants(result.state);
      if (problems.length > 0) throw new InvariantViolation(seed, result.steps, problems);
    }
  }

  return result;
}
