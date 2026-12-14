import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type Card, cardId, sameCard } from './cards.ts';
import { apply, createGame } from './game.ts';
import { seededRng, shuffle } from './rng.ts';
import { simulateGame, type SimulationResult } from './sim/simulate.ts';
import {
  chooseMove,
  createPersonalities,
  knockChance,
  knockTarget,
  type Personality,
  remember,
} from './solo-bot.ts';
import {
  cards,
  discard,
  drawDiscard,
  drawStock,
  id,
  midRound,
  play,
  resign,
} from './test/fixtures.ts';
import type { GameEvent, GameState } from './types.ts';
import { viewFor } from './views.ts';

const even: Personality = { boldness: 0.5, memory: Infinity, carelessness: 0 };
/** Careless, with each seat a different memory, as the bots at a table have. */
const forgetful = (playerId: string): Personality => ({
  boldness: 0.5,
  memory: 1 + (Number(playerId.slice(1)) % 3),
  carelessness: 1,
});
const never = () => 0.999999; // never knocks unless it's all but certain
const ids = (list: readonly Card[]) => list.map(cardId).sort();

const dealt = (card: string): GameEvent => ({
  type: 'dealt',
  roundNumber: 1,
  dealerId: id(0),
  discardTop: cards(card)[0]!,
});
const took = (seat: number, card: string): GameEvent => ({
  type: 'drew',
  playerId: id(seat),
  source: 'discard',
  card: cards(card)[0]!,
});
const threw = (seat: number, card: string): GameEvent => ({
  type: 'discarded',
  playerId: id(seat),
  card: cards(card)[0]!,
});

/** Player 1's position, with a hand and what they've seen happen. */
function position(hand: string, events: GameEvent[] = [], players = 2) {
  const spare = ['2C 3C 4C', '2D 3D 4D', '5C 6C 7C', '5D 6D 7D'];
  const state = midRound({
    players,
    hands: [hand, ...spare.slice(0, players - 1)],
    discard: '8C',
    currentSeat: 0,
  });
  const view = viewFor(state, id(0));
  return { state, view, memory: remember(view, events) };
}
const target = (hand: string, events: GameEvent[] = [], personality = even, players = 2) => {
  const { view, memory } = position(hand, events, players);
  return knockTarget(view, memory, personality);
};

/** Play a whole game of solo bots, calling `check` before each move with what the bot is given. */
function watch(
  seed: number,
  playerCount: number,
  check: (state: GameState, playerId: string, events: GameEvent[]) => void,
): void {
  const rng = seededRng(seed);
  let { state } = createGame(
    Array.from({ length: playerCount }, (_, i) => ({ id: id(i), name: id(i) })),
    rng,
  );
  let events: GameEvent[] = [];
  while (state.phase !== 'gameOver') {
    const seat = state.phase === 'awaitingDeal' ? state.dealerSeat : state.round!.currentSeat;
    const playerId = state.players[seat]!.id;
    check(state, playerId, events);
    // Now and then someone resigns, which puts cards back under the discards.
    const action =
      rng() < 0.005
        ? resign(Number(playerId.slice(1)) - 1)
        : chooseMove(viewFor(state, playerId), events, forgetful(playerId), rng)!;
    const result = apply(state, action, rng);
    if (!result.ok) throw new Error(result.error.message);
    state = result.state;
    events = [...events, ...result.events];
  }
}

const games = fc.record({ seed: fc.nat(), players: fc.integer({ min: 2, max: 5 }) });

describe('no cheating', { timeout: 30_000 }, () => {
  it('decides the same whatever the cards it cannot see', () => {
    fc.assert(
      fc.property(games, ({ seed, players }) => {
        watch(seed, players, (state, playerId, events) => {
          if (!state.round) return;
          const { taken } = remember(viewFor(state, playerId), events);
          const known = new Set([...taken.values()].flat().map(cardId));

          // Gather up the unplayed pile and the others' hidden cards, shuffle, and deal them back.
          const other = structuredClone(state);
          const hands = other.players.filter((p) => p.id !== playerId).map((p) => p.hand);
          const places = [other.round!.stock, ...hands].flatMap((place) =>
            place.map((card, i) => ({ place, i, card })).filter((x) => !known.has(cardId(x.card))),
          );
          const shuffled = shuffle(
            places.map((x) => x.card),
            seededRng(seed + 1),
          );
          places.forEach(({ place, i }, n) => (place[i] = shuffled[n]!));

          for (const personality of [even, forgetful(playerId)]) {
            const choose = (s: GameState) =>
              chooseMove(viewFor(s, playerId), events, personality, seededRng(seed));
            expect(choose(other)).toEqual(choose(state));
          }
        });
      }),
      { numRuns: 25 },
    );
  });

  it('remembers the round correctly', () => {
    fc.assert(
      fc.property(games, ({ seed, players }) => {
        watch(seed, players, (state, playerId, events) => {
          const r = state.round;
          if (!r) return;
          const has = (list: readonly Card[], card: Card) => list.some((c) => sameCard(c, card));
          for (const laps of [Infinity, 1, 2]) {
            const memory = remember(viewFor(state, playerId), events, laps);
            for (const card of memory.pile) expect(has(r.discard, card)).toBe(true);
            for (const card of r.stock) expect(has(memory.unseen, card)).toBe(true);
            for (const [holder, held] of memory.taken) {
              const hand = state.players.find((p) => p.id === holder)!.hand;
              for (const card of held) expect(has(hand, card)).toBe(true);
            }
            // Everything is somewhere: known, or among the cards it hasn't seen.
            const own = viewFor(state, playerId).you!.hand;
            const all = [...own, ...memory.pile, ...[...memory.taken.values()].flat()];
            expect(all.length + memory.unseen.length).toBe(52);
          }
        });
      }),
      { numRuns: 25 },
    );
  });
});

describe('remember', () => {
  it('tracks the discards, who took what, and its own turns', () => {
    const start = midRound({
      players: 2,
      hands: ['2S 3S 9H', '4D 5D 6D'],
      discard: 'KH',
      stock: '7C',
      currentSeat: 1,
    });
    const { state, events } = play(start, [
      drawDiscard(1),
      discard(1, '4D'),
      drawStock(0),
      discard(0, '7C'),
    ]);
    const memory = remember(viewFor(state, id(0)), [dealt('KH'), ...events]);
    expect(ids(memory.pile)).toEqual(['4D', '7C']);
    expect(ids(memory.taken.get(id(1)) ?? [])).toEqual(['KH']);
    expect(memory.turns).toBe(1);
    expect(memory.unseen).toHaveLength(52 - 3 - 2 - 1);
  });

  it('forgets a taken card once it is thrown back, and everything at the next deal', () => {
    const events = [dealt('KH'), took(1, 'KH'), threw(1, 'KH')];
    expect(position('2S 3S 9H', events).memory.taken.get(id(1))).toEqual([]);
    const later = position('2S 3S 9H', [...events, threw(0, '9D'), dealt('8C')]).memory;
    expect(ids(later.pile)).toEqual(['8C']);
    expect(later.turns).toBe(0);
  });

  it('forgets what happened before the last few laps of the table', () => {
    // Two players, so a lap is two turns.
    const events = [
      dealt('KH'),
      took(1, 'KH'),
      threw(1, '4D'), // turn 1
      threw(0, '9D'), // turn 2
      threw(1, '5D'), // turn 3
      took(0, '5D'),
      threw(0, '6S'), // turn 4
      threw(1, '7D'), // turn 5
    ];
    const { view } = position('2S 3S 9H', events);
    const recall = (laps: number) => remember(view, events, laps);
    const everything = recall(Infinity);
    expect(ids(everything.pile)).toEqual(['4D', '6S', '7D', '8C', '9D']);
    expect(ids(everything.taken.get(id(1)) ?? [])).toEqual(['KH']);

    const twoLaps = recall(2); // turns 2 to 5
    expect(ids(twoLaps.pile)).toEqual(['6S', '7D', '8C', '9D']);
    expect(twoLaps.taken.get(id(1))).toEqual([]);

    const oneLap = recall(1); // turns 4 and 5, and the top card, which is in view
    expect(ids(oneLap.pile)).toEqual(['6S', '7D', '8C']);
    for (const card of ['4D', '9D', 'KH']) expect(ids(oneLap.unseen)).toContain(card);
    expect(oneLap.turns).toBe(everything.turns);
  });

  it('treats reshuffled discards as unseen again, apart from the top one', () => {
    const { memory } = position('2S 3S 9H', [
      dealt('KH'),
      threw(1, 'QH'),
      threw(1, '8C'),
      { type: 'stockReshuffled', cardCount: 2 },
    ]);
    expect(ids(memory.pile)).toEqual(['8C']);
    expect(ids(memory.unseen)).toEqual(expect.arrayContaining(['KH', 'QH']));
  });
});

describe('when to knock', () => {
  const plain = '9S 8S 2H';

  it('is likelier with a higher score', () => {
    expect(knockChance(27, 24)).toBeGreaterThan(0.95);
    expect(knockChance(24, 24)).toBe(0.5);
    expect(knockChance(20, 24)).toBeLessThan(0.05);
  });

  it('is likelier earlier in the round', () => {
    const after = (turns: number) =>
      target(plain, [dealt('8C'), ...Array.from({ length: turns }, () => threw(0, '8C'))]);
    expect(after(0)).toBeLessThan(after(1));
    expect(after(1)).toBeLessThan(after(4));
  });

  it('is likelier with more opponents, since only the lowest hand loses', () => {
    expect(target(plain, [], even, 5)).toBeLessThan(target(plain));
  });

  it('is less likely when an opponent takes high cards, until they throw them back', () => {
    const one = [took(1, 'KH')];
    const two = [...one, took(1, 'QD')];
    expect(target(plain, one)).toBeGreaterThan(target(plain));
    expect(target(plain, two)).toBeGreaterThan(target(plain, one));
    expect(target(plain, [...two, threw(1, 'QD')])).toBeCloseTo(target(plain, one));
    expect(target(plain, [took(1, '5H')])).toBe(target(plain)); // a low card says little
  });

  it('is slightly likelier when an opponent takes an Ace, unless its tens have gone by', () => {
    const ace = took(1, 'AD');
    const oneGone = [threw(0, 'KD'), ace];
    const threeGone = [threw(0, 'KD'), threw(0, 'QD'), threw(0, 'JD'), ace];
    const turn = (n: number) => Array.from({ length: n }, () => threw(0, '2H'));
    // Compare with the same number of turns, so only the Ace and the tens differ.
    expect(target(plain, [ace])).toBeLessThan(target(plain));
    expect(target(plain, [ace])).toBeGreaterThan(target(plain) - 1.5);
    const oneGoneShift = target(plain, oneGone) - target(plain, turn(1));
    expect(oneGoneShift).toBeLessThan(0);
    expect(oneGoneShift).toBeGreaterThan(target(plain, [ace]) - target(plain));
    expect(target(plain, threeGone)).toBeGreaterThan(target(plain, turn(3)));
  });

  it('is less likely when an opponent has taken an Ace and a ten of its suit', () => {
    expect(target(plain, [took(1, 'AD'), took(1, 'KD')])).toBeGreaterThan(
      target(plain, [took(1, 'KD'), took(1, 'QH')]),
    );
  });

  it('is less likely with an Ace, more so with a ten, and less so once tens have gone by', () => {
    const ace = target('AS 8S 2H');
    const aceTen = target('AS KS 2H');
    expect(ace).toBeGreaterThan(target(plain));
    expect(aceTen).toBeGreaterThan(ace);

    const gone = [threw(1, 'QS'), threw(1, 'JS')];
    expect(target('AS KS 2H', gone)).toBeLessThan(aceTen);
    expect(target('AS KS 2H', [...gone, threw(1, '10S')])).toBe(target(plain));
    expect(target('AS 8S 2H', gone)).toBeLessThan(ace);
  });

  it('is likelier for a bold bot than a patient one', () => {
    expect(target(plain, [], { ...even, boldness: 1 })).toBeLessThan(target(plain));
    expect(target(plain, [], { ...even, boldness: 0 })).toBeGreaterThan(target(plain));
  });
});

describe('moves', () => {
  const choose = (opts: Parameters<typeof midRound>[0], events: GameEvent[] = []) =>
    chooseMove(viewFor(midRound(opts), id(0)), events, even, never);

  it('takes a discard that helps, and otherwise tries the unplayed pile', () => {
    const base = { players: 2, currentSeat: 0 };
    expect(choose({ ...base, hands: ['9S 5S 2H', '2C 3C 4C'], discard: 'KS' })).toEqual(
      drawDiscard(0),
    );
    expect(choose({ ...base, hands: ['9S 5S 2H', '2C 3C 4C'], discard: '3D' })).toEqual(
      drawStock(0),
    );
    expect(choose({ ...base, hands: ['9S 3H 2D', '2C 3C 4C'], discard: '10H' })).toEqual(
      drawDiscard(0),
    );
    // One point better, but the unplayed pile is likely to do more than that.
    expect(choose({ ...base, hands: ['9S 4H 3D', '2C 3C 4C'], discard: '6H' })).toEqual(
      drawStock(0),
    );
  });

  it('takes the card that makes 31', () => {
    expect(
      choose({ players: 2, currentSeat: 0, hands: ['AS KS 2H', '2C 3C 4C'], discard: 'JS' }),
    ).toEqual(drawDiscard(0));
  });

  it('sometimes takes or throws the wrong card when careless, and never when careful', () => {
    const careless = { ...even, carelessness: 1 };
    const take = midRound({
      players: 2,
      currentSeat: 0,
      hands: ['9S 4H 3D', '2C 3C 4C'],
      discard: '6H',
    });
    const toss = play(take, [drawDiscard(0)]).state;
    const moves = (state: GameState, personality: Personality) => {
      const rng = seededRng(5);
      return new Set(
        Array.from({ length: 200 }, () =>
          JSON.stringify(chooseMove(viewFor(state, id(0)), [], personality, rng)),
        ),
      );
    };
    expect(moves(take, even).size).toBe(1);
    expect(moves(take, careless).size).toBe(2);
    expect(moves(toss, even).size).toBe(1);
    expect(moves(toss, careless).size).toBeGreaterThan(1);
  });

  it('never misses the card that makes 31, however careless', () => {
    const rng = seededRng(9);
    const state = midRound({
      players: 2,
      currentSeat: 0,
      hands: ['AS KS 2H', '2C 3C 4C'],
      discard: 'JS',
      knockerSeat: 1, // so it can't knock instead
    });
    for (let i = 0; i < 200; i++) {
      expect(chooseMove(viewFor(state, id(0)), [], { ...even, carelessness: 1 }, rng)).toEqual(
        drawDiscard(0),
      );
    }
  });

  it('knocks with a very high score, but not if someone already has', () => {
    const opts = { players: 3, currentSeat: 0, hands: ['KS QS 10S', '2C 3C 4C', '2D 3D 4D'] };
    const choice = (o: typeof opts & { knockerSeat?: number }) =>
      chooseMove(viewFor(midRound(o), id(0)), [], even, () => 0.5)?.type;
    expect(choice(opts)).toBe('knock');
    expect(choice({ ...opts, knockerSeat: 1 })).toMatch(/^draw/);
  });

  it('throws away the least useful card', () => {
    const state = midRound({
      players: 2,
      currentSeat: 0,
      hands: ['KS 5S 9H', '2C 3C 4C'],
      stock: '7S',
    });
    const drawn = play(state, [drawStock(0)]);
    expect(chooseMove(viewFor(drawn.state, id(0)), drawn.events, even, never)).toEqual(
      discard(0, '9H'),
    );
  });

  it('keeps a suit the next player is collecting, when it makes no difference', () => {
    // 3H and 3D are equally useless. The next player has taken a Heart, or a Diamond.
    const state = midRound({
      players: 2,
      currentSeat: 0,
      hands: ['KS 5S 3H', 'QH QD 4C'],
      stock: '3D',
    });
    const drawn = play(state, [drawStock(0)]);
    const thrown = (card: string) =>
      chooseMove(viewFor(drawn.state, id(0)), [took(1, card), ...drawn.events], even, never);
    expect(thrown('QH')).toEqual(discard(0, '3D'));
    expect(thrown('QD')).toEqual(discard(0, '3H'));
  });

  it('does nothing when it is not its turn', () => {
    const state = midRound({ players: 2, currentSeat: 1, hands: ['KS 5S 2H', '2C 3C 4C'] });
    expect(chooseMove(viewFor(state, id(0)), [], even, never)).toBeNull();
    expect(chooseMove(viewFor(state, 'stranger'), [], even, never)).toBeNull();
  });
});

describe('personalities', () => {
  it('are careless to different degrees, at random', () => {
    const rng = seededRng(13);
    const levels = Array.from({ length: 50 }, () => createPersonalities(4, rng))
      .flat()
      .map((p) => p.carelessness);
    expect(Math.min(...levels)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...levels)).toBeLessThan(1);
    expect(levels.filter((c) => c < 0.5).length).toBeGreaterThan(50);
    expect(levels.filter((c) => c > 0.5).length).toBeGreaterThan(50);
  });

  it('remember 1 to 3 laps, at random', () => {
    const rng = seededRng(11);
    const memories = Array.from({ length: 50 }, () => createPersonalities(4, rng))
      .flat()
      .map((p) => p.memory);
    expect(new Set(memories)).toEqual(new Set([1, 2, 3]));
  });

  it('are spread out across a table', () => {
    const rng = seededRng(7);
    for (let i = 0; i < 50; i++) {
      const sorted = createPersonalities(4, rng)
        .map((p) => p.boldness)
        .sort();
      sorted.forEach((b, n) => {
        expect(b).toBeGreaterThanOrEqual(n / 4);
        expect(b).toBeLessThan((n + 1) / 4);
      });
    }
  });
});

describe('over many games', { timeout: 60_000 }, () => {
  const run = (
    strategy: 'solo' | 'solo-greedy' | 'solo-random',
    count: number,
    playerCount: number,
  ) =>
    Array.from({ length: count }, (_, seed) =>
      simulateGame({ seed, playerCount, strategy, maxSteps: 5_000 }),
    );
  const soloWins = (results: SimulationResult[]) =>
    results.filter((r) => r.personalities.has(r.state.winnerId ?? '')).length / results.length;

  it('beats bots that move at random, and careful ones beat greedy bots more than careless ones', () => {
    expect(soloWins(run('solo-random', 100, 2))).toBeGreaterThan(0.95);
    const games = run('solo-greedy', 600, 2);
    const carelessness = (r: SimulationResult) => [...r.personalities.values()][0]!.carelessness;
    const careful = games.filter((r) => carelessness(r) < 1 / 3);
    const careless = games.filter((r) => carelessness(r) > 2 / 3);
    expect(soloWins(careful)).toBeGreaterThan(soloWins(careless) + 0.05);
  });

  it('always finishes, and bold bots knock sooner and with less than patient ones', () => {
    const knocks = run('solo', 100, 5).flatMap((r) =>
      r.knocks.map((k) => ({ ...k, boldness: r.personalities.get(k.playerId)!.boldness })),
    );
    const average = (list: typeof knocks, key: 'score' | 'turn') =>
      list.reduce((sum, k) => sum + k[key], 0) / list.length;
    const bold = knocks.filter((k) => k.boldness > 2 / 3);
    const patient = knocks.filter((k) => k.boldness < 1 / 3);
    expect(average(bold, 'score')).toBeLessThan(average(patient, 'score') - 1);
    expect(average(bold, 'turn')).toBeLessThan(average(patient, 'turn'));
  });
});
