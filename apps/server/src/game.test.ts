import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Card, cardId, type GameView, type Rng, seededRng } from '@scit-scat/engine';
import type { TableState } from '@scit-scat/protocol';
import { resetDatabase } from './test/database.ts';
import { Client, startGame, startServer, tableOf, type TestServer } from './test/harness.ts';

let server: TestServer | null = null;
const clients: Client[] = [];

beforeEach(() => resetDatabase());

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await server?.close();
  server = null;
});

async function setup(count: number, env: Record<string, string> = {}) {
  // Bots move far faster than people, so lift the move rate limit.
  server = await startServer({ RATE_LIMIT_MOVES: '0', ...env });
  const result = await tableOf(server, count);
  clients.push(...result.clients);
  await startGame(result.host, result.clients);
  return result;
}

/** The move a simple bot makes from what its own view shows. */
function chooseMove(view: GameView, rng: Rng): { type: string; card?: Card } | null {
  const legal = view.you?.legalActions ?? [];
  if (legal.includes('deal')) return { type: 'deal' };
  if (legal.includes('discard')) {
    const hand = view.you?.hand ?? [];
    return { type: 'discard', card: hand[Math.floor(rng() * hand.length)] };
  }
  if (legal.includes('knock') && rng() < 0.15) return { type: 'knock' };
  if (legal.includes('drawStock')) return { type: rng() < 0.5 ? 'drawStock' : 'drawDiscard' };
  return null;
}

/** Play until the game ends, waiting for every client to see each move. */
async function playToEnd(players: Client[], rng: Rng, maxMoves = 20_000): Promise<number> {
  for (let moves = 0; moves < maxMoves; moves++) {
    const watching = players.filter((p) => p.state !== null);
    if (watching.every((p) => p.game?.phase === 'gameOver')) return moves;
    const actor = watching.find((p) => (p.game?.you?.legalActions.length ?? 0) > 0);
    if (!actor?.game) throw new Error('nobody can move');
    const move = chooseMove(actor.game, rng);
    if (!move) throw new Error('no move chosen');
    const { version } = await actor.move(move);
    await Promise.all(watching.map((p) => p.synced(version ?? 0)));
  }
  throw new Error('game did not finish');
}

/** Every card object in a value, with the path where it was found. */
function cardsIn(value: unknown, path = '', found: { path: string; id: string }[] = []) {
  if (Array.isArray(value)) value.forEach((v, i) => cardsIn(v, `${path}[${i}]`, found));
  else if (value && typeof value === 'object') {
    if ('rank' in value && 'suit' in value) found.push({ path, id: cardId(value as Card) });
    else for (const [k, v] of Object.entries(value)) cardsIn(v, `${path}.${k}`, found);
  }
  return found;
}

/** Cards may only appear in your own hand, your drawn card, the discard top, and revealed results. */
const ALLOWED_CARD_PATHS = [
  /^\.game\.you\.hand\[/,
  /^\.game\.you\.drawnCard$/,
  /^\.game\.discardTop$/,
  /^\.game\.lastRound\.hands\[/,
];

function assertPrivate(clients: Client[]): void {
  const handsByVersion = new Map<number, Map<string, string[]>>();
  for (const client of clients) {
    for (const state of client.states) {
      if (!state?.game) continue;
      for (const { path } of cardsIn(state)) {
        expect(
          ALLOWED_CARD_PATHS.some((re) => re.test(path)),
          `${client.name}: card at ${path}`,
        ).toBe(true);
      }
      expect(JSON.stringify(state.game.players)).not.toContain('"hand"');
      const hands = handsByVersion.get(state.game.version) ?? new Map<string, string[]>();
      hands.set(client.id, (state.game.you?.hand ?? []).map(cardId));
      handsByVersion.set(state.game.version, hands);
    }
    // Events never reveal a card drawn from the face-down stock.
    for (const event of client.events) {
      if (event.type === 'drew' && event.source === 'stock')
        expect(event).not.toHaveProperty('card');
    }
  }
  // At any moment, the hands different clients were shown never overlap.
  for (const hands of handsByVersion.values()) {
    const all = [...hands.values()].flat();
    expect(new Set(all).size).toBe(all.length);
  }
}

describe('full games over real sockets', () => {
  it('8 players play a complete game to a single winner, and nobody sees another hand', async () => {
    const { clients: players } = await setup(8);
    const moves = await playToEnd(players, seededRng(8));
    const final = players[0]!.game!;
    expect(final.phase).toBe('gameOver');
    expect(final.winnerId).not.toBeNull();
    expect(final.players.filter((p) => p.status === 'active')).toHaveLength(1);
    expect(players.every((p) => p.state?.status === 'finished')).toBe(true);
    expect(moves).toBeGreaterThan(8);
    // Knocking out 7 players with 3 chips plus Grace each takes at least 28 losses: 4+ rounds.
    expect(final.roundNumber).toBeGreaterThanOrEqual(4);
    assertPrivate(players);

    // Everyone received the same public event log, ending with the winner.
    const log = JSON.stringify(players[0]!.events);
    for (const p of players) expect(JSON.stringify(p.events)).toBe(log);
    expect(players[0]!.events.at(-1)).toMatchObject({ type: 'gameOver', winnerId: final.winnerId });
  }, 60_000);

  it.each([2, 3, 5])(
    '%i players play to a winner',
    async (count) => {
      const { clients: players } = await setup(count);
      await playToEnd(players, seededRng(count));
      expect(players[0]!.game?.winnerId).not.toBeNull();
      assertPrivate(players);
    },
    60_000,
  );

  it('once the game is over, the table name can be used again (decision 17)', async () => {
    const { clients: players, host } = await setup(2);
    await playToEnd(players, seededRng(1));
    await host.ok('table:create', { name: 'Test Table' });
    expect(host.state?.status).toBe('lobby');
  }, 30_000);
});

describe('game requests', () => {
  it('everyone sees the shuffled seats, the dealer, and a 30-second auto-deal deadline', async () => {
    const before = Date.now();
    const { clients: players } = await setup(3, { AUTO_DEAL_MS: '30000' });
    const state = players[0]!.state as TableState;
    expect(state.game?.phase).toBe('awaitingDeal');
    expect(state.autoDealAt).toBeGreaterThanOrEqual(before + 29_000);
    const dealer = players.find((p) => p.id === state.game?.dealerId);
    expect(dealer?.game?.you?.legalActions).toEqual(['deal']);
  });

  it('only the player whose turn it is can move', async () => {
    const { clients: players } = await setup(3);
    const dealer = players.find((p) => p.game?.you?.legalActions.includes('deal'))!;
    const other = players.find((p) => p !== dealer)!;
    expect(
      await other.fails('game:action', { version: other.game!.version, move: { type: 'deal' } }),
    ).toBe('NOT_DEALER');
    const { version } = await dealer.move({ type: 'deal' });
    await Promise.all(players.map((p) => p.synced(version!)));
    const current = players.find((p) => p.id === p.game?.currentPlayerId)!;
    const idle = players.find((p) => p !== current)!;
    expect(
      await idle.fails('game:action', { version: idle.game!.version, move: { type: 'drawStock' } }),
    ).toBe('NOT_YOUR_TURN');
  });

  it('rejects a move made against an old version, e.g. a double tap', async () => {
    const { clients: players } = await setup(2);
    const dealer = players.find((p) => p.game?.you?.legalActions.includes('deal'))!;
    const version = dealer.game!.version;
    await dealer.ok('game:action', { version, move: { type: 'deal' } });
    expect(await dealer.fails('game:action', { version, move: { type: 'deal' } })).toBe(
      'STALE_STATE',
    );
  });

  it('rejects malformed moves', async () => {
    const { clients: players } = await setup(2);
    const p = players[0]!;
    const v = p.game!.version;
    for (const payload of [
      { version: v, move: { type: 'cheat' } },
      { version: v, move: { type: 'discard', card: { rank: '1', suit: 'S' } } },
      { version: -1, move: { type: 'deal' } },
      { move: { type: 'deal' } },
      null,
    ]) {
      expect(await p.fails('game:action', payload)).toBe('INVALID_REQUEST');
    }
  });

  it('a move before the game starts is rejected', async () => {
    server = await startServer();
    const { host, clients: all } = await tableOf(server, 2);
    clients.push(...all);
    expect(await host.fails('game:action', { version: 0, move: { type: 'deal' } })).toBe(
      'GAME_NOT_STARTED',
    );
  });
});

describe('auto-deal (decision 13)', () => {
  it('deals for the dealer when they do nothing', async () => {
    const { clients: players } = await setup(3, { AUTO_DEAL_MS: '150' });
    await Promise.all(players.map((p) => p.waitFor(() => p.game?.phase === 'awaitingDraw')));
    expect(players[0]!.state?.autoDealAt).toBeNull();
    expect(players[0]!.events.map((e) => e.type)).toContain('dealt');
  });

  it('is cancelled when the dealer deals in time', async () => {
    const { clients: players } = await setup(2, { AUTO_DEAL_MS: '300' });
    const dealer = players.find((p) => p.game?.you?.legalActions.includes('deal'))!;
    await dealer.move({ type: 'deal' });
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(dealer.events.filter((e) => e.type === 'dealt')).toHaveLength(1);
  });
});

describe('leaving, resigning, kicking and cancelling during play', () => {
  it('resigning keeps you at the table as a spectator (decision 18)', async () => {
    const { clients: players } = await setup(3);
    const quitter = players[1]!;
    await quitter.ok('game:resign');
    await Promise.all(
      players.map((p) =>
        p.waitFor(() => p.game?.players.some((x) => x.status === 'resigned') ?? false),
      ),
    );
    expect(quitter.state?.status).toBe('playing');
    expect(quitter.game?.you?.status).toBe('resigned');
    expect(quitter.game?.you?.legalActions).toEqual([]);
    expect(await quitter.fails('game:resign')).toBe('NOT_A_PLAYER');
  });

  it('leaving mid-game resigns you and takes you away from the table', async () => {
    const { clients: players } = await setup(3);
    const quitter = players[2]!;
    await quitter.ok('table:leave');
    expect(quitter.state).toBeNull();
    await players[0]!.waitFor(() => players[0]!.state?.members.length === 2);
    const summary = players[0]!.game?.players.find((p) => p.id === quitter.id);
    expect(summary?.status).toBe('resigned');
    expect(players[0]!.game?.pot).toBe(3);
  });

  it('when the second-to-last player leaves, the other wins', async () => {
    const { clients: players } = await setup(2);
    await players[1]!.ok('table:leave');
    await players[0]!.waitFor(() => players[0]!.state?.status === 'finished');
    expect(players[0]!.game?.winnerId).toBe(players[0]!.id);
  });

  it('the creator can kick a player mid-game; play carries on', async () => {
    const { host, clients: players } = await setup(3);
    const target = players.find((p) => p !== host)!;
    await host.ok('table:kick', { playerId: target.id });
    await target.waitFor(() => target.state === null);
    expect(target.departures).toEqual(['kicked']);
    await host.waitFor(() => host.game?.players.some((p) => p.status === 'kicked') ?? false);
    expect(host.state?.status).toBe('playing');
  });

  // Retried because hands are random: about 1 draw in 300 is a Scit Scat, which ends the round.
  it(
    'kicking the player whose turn it is, mid-turn, passes the turn on (decision 20)',
    { retry: 2 },
    async () => {
      const { host, clients: players } = await setup(3);
      const sync = (version = 0) => Promise.all(players.map((p) => p.synced(version)));
      const dealer = players.find((p) => p.game?.you?.legalActions.includes('deal'))!;
      await sync((await dealer.move({ type: 'deal' })).version);
      if (host.game?.currentPlayerId === host.id) {
        // The host can't kick themselves; let them take a turn first.
        await sync((await host.move({ type: 'drawStock' })).version);
        await sync((await host.move({ type: 'discard', card: host.game.you!.hand[0] })).version);
      }
      const current = players.find((p) => p.id === host.game?.currentPlayerId)!;
      await sync((await current.move({ type: 'drawStock' })).version);
      expect(current.game?.you?.hand).toHaveLength(4);

      await host.ok('table:kick', { playerId: current.id });
      await host.waitFor(
        () => host.game?.players.find((p) => p.id === current.id)?.status === 'kicked',
      );
      expect(host.game?.currentPlayerId).not.toBe(current.id);
      expect(host.game?.phase).toBe('awaitingDraw');
      const remaining = players.filter((p) => p !== current);
      await Promise.all(remaining.map((p) => p.synced(host.game!.version)));
      const next = remaining.find((p) => p.id === host.game?.currentPlayerId)!;
      await next.move({ type: 'drawStock' });
    },
  );

  it('the host cannot walk away from a game in progress, only once it is over', async () => {
    const { host, clients: players } = await setup(2);
    expect(await host.fails('table:leave')).toBe('HOST_MUST_STAY');
    await players[1]!.ok('game:resign');
    await host.waitFor(() => host.state?.status === 'finished');
    await host.ok('table:leave');
    expect(host.state).toBeNull();
  });

  it('the creator keeps their controls after resigning (decision 16)', async () => {
    const { host, clients: players } = await setup(4);
    await host.ok('game:resign');
    const target = players.find((p) => p !== host)!;
    await host.ok('table:kick', { playerId: target.id });
    await host.ok('table:cancel');
    await host.waitFor(() => host.state?.status === 'cancelled');
  });

  it('cancelling ends the game at once with no winner (decision 7)', async () => {
    const { host, clients: players } = await setup(3);
    await host.ok('table:cancel');
    await Promise.all(players.map((p) => p.waitFor(() => p.state?.status === 'cancelled')));
    expect(players[1]!.game?.cancelled).toBe(true);
    expect(players[1]!.game?.winnerId).toBeNull();
    expect(players[1]!.events.at(-1)).toEqual({ type: 'gameCancelled' });
    expect(await host.fails('table:cancel')).toBe('TABLE_CLOSED');
  });

  it('reconnecting mid-game puts you back in your seat with your hand', async () => {
    const { clients: players } = await setup(3);
    const dealer = players.find((p) => p.game?.you?.legalActions.includes('deal'))!;
    const { version } = await dealer.move({ type: 'deal' });
    const bob = players.find((p) => p !== dealer)!;
    await bob.synced(version!);
    const hand = bob.game?.you?.hand;
    bob.close();

    const again = await Client.connect(server!, bob.name, { cookie: bob.cookie, id: bob.id });
    clients.push(again);
    expect(again.game?.you?.hand).toEqual(hand);
    expect(again.game?.version).toBe(version);
  });
});
