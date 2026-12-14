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
  STRATEGIES,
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
  !STRATEGIES.includes(strategy)
) {
  console.error('Usage: sim [--games N] [--players 2-8|N] [--seed N]');
  console.error(`           [--strategy ${STRATEGIES.join('|')}]`);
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

/** How each kind of player did. `expected` is the wins they'd have if everyone were equal. */
const groups = new Map<
  string,
  { wins: number; expected: number; knocks: number; score: number; turn: number; lost: number }
>();
/** Solo bots are counted three times: by boldness, memory and carelessness. */
function groupsOf(result: SimulationResult, playerId: string): string[] {
  const personality = result.personalities.get(playerId);
  if (!personality) return ['other bots'];
  const { boldness, memory, carelessness } = personality;
  return [
    boldness < 1 / 3 ? 'solo: patient' : boldness < 2 / 3 ? 'solo: middling' : 'solo: bold',
    `solo: ${memory} lap${memory === 1 ? '' : 's'}`,
    carelessness < 1 / 3
      ? 'solo: careful'
      : carelessness < 2 / 3
        ? 'solo: so-so'
        : 'solo: careless',
  ];
}
function tally(result: SimulationResult): void {
  const each = (
    playerId: string,
    update: (g: NonNullable<ReturnType<typeof groups.get>>) => void,
  ) => {
    for (const name of groupsOf(result, playerId)) {
      const g = groups.get(name) ?? { wins: 0, expected: 0, knocks: 0, score: 0, turn: 0, lost: 0 };
      groups.set(name, g);
      update(g);
    }
  };
  for (const p of result.state.players) {
    each(p.id, (g) => {
      g.expected += 1 / result.state.players.length;
      if (p.id === result.state.winnerId) g.wins += 1;
    });
  }
  for (const knock of result.knocks) {
    each(knock.playerId, (g) => {
      g.knocks += 1;
      g.score += knock.score;
      g.turn += knock.turn;
      if (knock.lost) g.lost += 1;
    });
  }
}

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
    tally(result);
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

if (strategy.startsWith('solo')) {
  console.log('\n  wins are relative to an equal share: 1.00 is average');
  for (const [name, g] of [...groups].sort()) {
    const per = (n: number) => (n / g.knocks).toFixed(1);
    console.log(
      `  ${name.padEnd(16)} wins ${(g.wins / g.expected).toFixed(2)}   knocks with ${per(g.score)}` +
        ` on turn ${per(g.turn)}, and loses ${((100 * g.lost) / g.knocks).toFixed(0)}% of them`,
    );
  }
}

process.exit(failures > 0 ? 1 : 0);
