// Simulator CLI: plays bot games to completion and checks invariants after every action.
//
//   pnpm --filter @scit-scat/engine sim                       # 1,000 games, 2–8 players
//   pnpm --filter @scit-scat/engine sim --games 10000 --remove-chance 0.002
//   pnpm --filter @scit-scat/engine sim --games 1 --players 4 --seed 42 --verbose

import { parseArgs } from 'node:util';
import { describeEvent } from '../describe.ts';
import {
  InvariantViolation,
  type SimulationResult,
  simulateGame,
  type Strategy,
} from './simulate.ts';

const { values } = parseArgs({
  options: {
    games: { type: 'string', default: '1000' },
    players: { type: 'string', default: '2-8' },
    seed: { type: 'string' },
    strategy: { type: 'string', default: 'mixed' },
    'remove-chance': { type: 'string', default: '0' },
    verbose: { type: 'boolean', default: false },
  },
});

const games = Number(values.games);
const [minPlayers, maxPlayers] = values.players.includes('-')
  ? values.players.split('-').map(Number)
  : [Number(values.players), Number(values.players)];
const baseSeed =
  values.seed === undefined ? Math.floor(Math.random() * 2 ** 31) : Number(values.seed);
const strategy = values.strategy as Strategy;
const removeChance = Number(values['remove-chance']);

if (
  !Number.isInteger(games) ||
  games < 1 ||
  !minPlayers ||
  !maxPlayers ||
  minPlayers > maxPlayers ||
  !['random', 'greedy', 'mixed'].includes(strategy)
) {
  console.error(
    'Usage: sim [--games N] [--players 2-8|N] [--seed N] [--strategy random|greedy|mixed]',
  );
  console.error('           [--remove-chance 0..1] [--verbose]');
  process.exit(2);
}

const started = performance.now();
const totals = {
  rounds: 0,
  steps: 0,
  scitScats: 0,
  dealtScitScats: 0,
  doOvers: 0,
  reshuffles: 0,
  removals: 0,
};
let failures = 0;

for (let i = 0; i < games; i++) {
  const seed = baseSeed + i;
  const playerCount = minPlayers + (i % (maxPlayers - minPlayers + 1));
  try {
    const result: SimulationResult = simulateGame({
      seed,
      playerCount,
      strategy,
      removeChance,
      onEvent: values.verbose
        ? (event, state) => {
            const nameOf = (id: string) => state.players.find((p) => p.id === id)?.name ?? id;
            console.log(describeEvent(event, nameOf));
          }
        : undefined,
    });
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += result[key];
  } catch (err) {
    failures += 1;
    const detail = err instanceof InvariantViolation ? err.message : String(err);
    console.error(`FAILED (players=${playerCount}): ${detail}`);
  }
}

const seconds = (performance.now() - started) / 1000;
const avg = (n: number) => (n / games).toFixed(2);
console.log(`
Simulated ${games} games (${minPlayers}–${maxPlayers} players, ${strategy} bots, seeds ${baseSeed}–${baseSeed + games - 1}) in ${seconds.toFixed(1)}s
  rounds per game        ${avg(totals.rounds)}
  actions per game       ${avg(totals.steps)}
  Scit Scats             ${totals.scitScats} (${totals.dealtScitScats} dealt)
  do-overs               ${totals.doOvers}
  stock reshuffles       ${totals.reshuffles}
  players removed        ${totals.removals}
  failures               ${failures}`);

process.exit(failures > 0 ? 1 : 0);
