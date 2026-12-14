import { afterEach, describe, expect, it } from 'vitest';
import { seededRng } from '@scit-scat/engine';
import type { TableSnapshot, TableStore } from './store.ts';
import { TableService } from './table-service.ts';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let tables: TableService;
afterEach(() => tables.close());

describe('when saving is slower than the bots', () => {
  it('nobody is shown a move before it is saved', async () => {
    const saved: number[] = [];
    const shown: number[] = [];
    const errors: unknown[] = [];
    const store = {
      save: async (s: TableSnapshot) => {
        await pause(15);
        saved.push(s.game?.version ?? -1);
      },
    } as unknown as TableStore;
    tables = new TableService({
      autoDealMs: 1,
      botTurnMs: 1,
      botDealMs: 1,
      rng: seededRng(1),
      store,
      isConnected: () => true,
      onChange: ({ table }) => {
        const version = table.game?.version ?? -1;
        shown.push(version);
        expect(saved).toContain(version);
      },
      onChat: () => {},
      onError: (error) => errors.push(error),
    });
    const ann = { id: 'ann', name: 'Ann', isAdmin: false };
    for (let game = 0; game < 4; game++) {
      await tables.startSolo(ann, 4);
      await pause(250);
      await tables.leave(ann);
    }
    expect(errors).toEqual([]);
    expect(shown.length).toBeGreaterThan(15);
  });
});

describe('automatic dealing', () => {
  it('gives the next dealer a fresh countdown after a deal straight into a Scit Scat', async () => {
    tables = new TableService({
      autoDealMs: 300,
      botTurnMs: 1,
      botDealMs: 1,
      rng: seededRng(482), // Bob deals first, and someone is dealt 31
      store: { save: async () => {} } as unknown as TableStore,
      isConnected: () => true,
      onChange: () => {},
      onChat: () => {},
      onError: (error) => {
        throw error;
      },
    });
    const ann = { id: 'ann', name: 'Ann', isAdmin: true };
    const bob = { id: 'bob', name: 'Bob', isAdmin: false };
    await tables.create(ann, 'Friends');
    await tables.join(bob, 'Friends');
    await tables.start(ann);
    const table = tables.tableOf('ann')!;
    expect(table.game?.players[table.game.dealerSeat]?.id).toBe('bob');

    await pause(200);
    const dealtAt = Date.now();
    await tables.move(bob, table.game!.version, { type: 'deal' });
    expect(table.game?.lastRound?.dealtScitScat).toBe(true);
    expect(table.game?.players[table.game.dealerSeat]?.id).toBe('ann');
    expect(table.autoDeal!.at).toBeGreaterThanOrEqual(dealtAt + 300);
  });
});

describe('what people are playing, for the Users page', () => {
  it('names the table during a game, says single player, and is null otherwise', async () => {
    tables = new TableService({
      autoDealMs: 60_000,
      botTurnMs: 60_000,
      botDealMs: 60_000,
      rng: seededRng(1),
      store: { save: async () => {} } as unknown as TableStore,
      isConnected: () => true,
      onChange: () => {},
      onChat: () => {},
      onError: (error) => {
        throw error;
      },
    });
    const ann = { id: 'ann', name: 'Ann', isAdmin: true };
    const bob = { id: 'bob', name: 'Bob', isAdmin: false };
    const cat = { id: 'cat', name: 'Cat', isAdmin: false };
    await tables.create(ann, 'Friends');
    await tables.join(bob, 'Friends');
    expect(tables.playingOf('bob')).toBeNull(); // still in the lobby
    await tables.start(ann);
    expect(tables.playingOf('bob')).toEqual({ singlePlayer: false, tableName: 'Friends' });
    await tables.resign(bob);
    expect(tables.playingOf('bob')).toBeNull(); // only watching now

    await tables.startSolo(cat, 2);
    expect(tables.playingOf('cat')).toEqual({
      singlePlayer: true,
      tableName: 'Cat // single player',
    });
    expect(tables.playingOf('nobody')).toBeNull();
  });
});
