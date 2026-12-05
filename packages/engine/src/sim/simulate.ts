import { type Bot, greedyBot, randomBot } from '../bots.ts';
import { apply, createGame } from '../game.ts';
import { checkInvariants } from '../invariants.ts';
import { type Rng, seededRng } from '../rng.ts';
import type { GameEvent, GameState, RemovalReason } from '../types.ts';

export type Strategy = 'random' | 'greedy' | 'mixed';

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
  const bots = new Map<string, Bot>(
    players.map((p, i) => [
      p.id,
      strategy === 'random' || (strategy === 'mixed' && i % 2 === 1)
        ? randomBot()
        : greedyBot(20 + Math.floor(rng() * 10)),
    ]),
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
  };

  const record = (events: GameEvent[], state: GameState): void => {
    for (const event of events) {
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
    result.state = outcome.state;
    record(outcome.events, outcome.state);

    if (check) {
      const problems = checkInvariants(result.state);
      if (problems.length > 0) throw new InvariantViolation(seed, result.steps, problems);
    }
  }

  return result;
}
