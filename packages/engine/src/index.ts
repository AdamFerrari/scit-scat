// Pure Scit Scat rules engine (see docs/plan.md §3.1). Nothing in this package performs I/O,
// apart from the simulator CLI in src/sim/cli.ts, which is not exported.

export * from './cards.ts';
export * from './rng.ts';
export * from './types.ts';
export { apply, createGame, dealWithDeck, nextActiveSeat, type NewPlayer } from './game.ts';
export * from './views.ts';
export { checkInvariants } from './invariants.ts';
export { describeEvent } from './describe.ts';
export { type Bot, greedyBot, randomBot } from './bots.ts';
export { chooseMove, createPersonalities, MEMORY, type Personality } from './solo-bot.ts';
export {
  InvariantViolation,
  simulateGame,
  type SimulationOptions,
  type SimulationResult,
  type Strategy,
} from './sim/simulate.ts';
