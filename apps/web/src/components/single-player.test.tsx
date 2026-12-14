// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createGame, type GameView, seededRng, viewFor } from '@scit-scat/engine';
import type { TableState } from '@scit-scat/protocol';
import type { Me } from '../api.ts';
import type { GameConnection, Snapshot } from '../store/connection.ts';
import { ConnectionContext, MeContext } from '../store/context.tsx';
import { Game } from './Game.tsx';
import { GameOver } from './GameOver.tsx';
import { Home } from './Home.tsx';
import { TableMenu } from './TableMenu.tsx';

afterEach(cleanup);
// jsdom doesn't implement <dialog>'s methods.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

const PLAYERS = [
  { id: 'me', name: 'Ann' },
  { id: 'bot-1', name: 'Carmela' },
  { id: 'bot-2', name: 'Paulie' },
];

function table(singlePlayer: boolean, extra: Partial<TableState> = {}, game = view()): TableState {
  return {
    id: 't',
    name: singlePlayer ? 'Ann // single player' : 'Friends',
    status: 'playing',
    creatorId: 'me',
    youAreCreator: true,
    singlePlayer,
    members: PLAYERS.map((p) => ({ ...p, connected: true, bot: singlePlayer && p.id !== 'me' })),
    game,
    autoDealAt: null,
    serverNow: 0,
    ...extra,
  };
}

function view(extra: Partial<GameView> = {}): GameView {
  return { ...viewFor(createGame(PLAYERS, seededRng(1)).state, 'me'), ...extra };
}

/** You're out; `winnerId` is the winner, if there is one. */
function knockedOut(winnerId: string | null): GameView {
  const game = view({ phase: 'gameOver', winnerId });
  return { ...game, you: game.you && { ...game.you, status: 'eliminated' } };
}

function show(element: ReactNode, { answer = null as string | null, isAdmin = false } = {}) {
  const snapshot = { status: 'connected', feed: [], busy: false, clockOffset: 0 } as unknown;
  const connection = {
    subscribe: () => () => {},
    getSnapshot: () => snapshot as Snapshot,
    startSolo: vi.fn().mockResolvedValue(answer),
    leave: vi.fn().mockResolvedValue(null),
    clearDeparture: vi.fn(),
    deal: vi.fn().mockResolvedValue(null),
  };
  render(
    <MeContext.Provider value={{ id: 'me', name: 'Ann', isAdmin, isOwner: false } as Me}>
      <ConnectionContext.Provider value={connection as unknown as GameConnection}>
        {element}
      </ConnectionContext.Provider>
    </MeContext.Provider>,
  );
  return connection;
}

describe('the start screen', () => {
  const home = <Home onLogout={() => {}} onManageUsers={() => {}} />;

  it.each([true, false])('offers 1 to 4 opponents (admin: %s)', async (isAdmin) => {
    const connection = show(home, { isAdmin });
    const select = screen.getByLabelText('Opponents (bots)');
    expect([...select.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
    await userEvent.selectOptions(select, '4');
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(connection.startSolo).toHaveBeenCalledWith(4);
  });

  it('says why if the game could not be started', async () => {
    show(home, { answer: 'Leave your current table first' });
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Leave your current table first');
  });
});

describe('the game', () => {
  it('marks the bots and has no chat box in single player', () => {
    show(<Game table={table(true)} />);
    expect(screen.getAllByRole('img', { name: 'bot' })).toHaveLength(2);
    expect(screen.queryByLabelText('disconnected')).toBeNull();
    expect(screen.queryByLabelText('Chat message')).toBeNull();
  });

  it('is unchanged with other people', () => {
    show(<Game table={table(false)} />);
    expect(screen.queryByRole('img', { name: 'bot' })).toBeNull();
    expect(screen.getByLabelText('Chat message')).toBeTruthy();
  });

  it('lets you tell a bot to deal now, but not someone else at a multiplayer table', async () => {
    const waiting = view({ phase: 'awaitingDeal', dealerId: 'bot-1' });
    const game = { ...waiting, you: waiting.you && { ...waiting.you, legalActions: [] } };
    const connection = show(<Game table={table(true, { autoDealAt: Date.now() + 9000 }, game)} />);
    expect(screen.getByText(/Waiting for/).textContent).toContain('Carmela');
    await userEvent.click(screen.getByRole('button', { name: 'Deal now' }));
    expect(connection.deal).toHaveBeenCalledOnce();
    cleanup();
    show(<Game table={table(false, { autoDealAt: Date.now() + 9000 }, game)} />);
    expect(screen.queryByRole('button', { name: 'Deal now' })).toBeNull();
  });

  it('has only Quit game in the menu, and asks first', async () => {
    const connection = show(<TableMenu table={table(true)} />);
    for (const name of ['Resign', 'Leave table', 'Cancel game', 'Remove Carmela']) {
      expect(screen.queryByRole('button', { name, hidden: true }), name).toBeNull();
    }
    await userEvent.click(screen.getByRole('button', { name: 'Quit game', hidden: true }));
    expect(connection.leave).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Quit', hidden: true }));
    expect(connection.leave).toHaveBeenCalled();
  });
});

describe('the end of the game', () => {
  const over = (singlePlayer: boolean, game: GameView) => (
    <GameOver table={table(singlePlayer, { status: 'finished' }, game)} />
  );
  const heading = () => screen.getByRole('heading', { level: 2 }).textContent;

  it('says you were knocked out, and plays again with as many opponents', async () => {
    const connection = show(over(true, knockedOut(null)));
    expect(heading()).toBe('You were knocked out');
    expect(screen.queryByText(/finishes with/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Play again' }));
    expect(connection.startSolo).toHaveBeenCalledWith(2);
  });

  it('also names the winner, if only one bot was left', () => {
    show(over(true, knockedOut('bot-1')));
    expect(heading()).toBe('You were knocked out');
    expect(screen.getByText(/^Carmela finishes with/)).toBeTruthy();
  });

  it('says when you win', () => {
    show(over(true, view({ phase: 'gameOver', winnerId: 'me' })));
    expect(heading()).toBe('You win! 🏆');
    expect(screen.getByText(/^You finish with/)).toBeTruthy();
  });

  it('has no Play again with other people, and names the winner', () => {
    show(over(false, knockedOut('bot-1')));
    expect(heading()).toBe('Carmela wins! 🏆');
    expect(screen.queryByRole('button', { name: 'Play again' })).toBeNull();
  });
});
