// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameView, PlayerSummary, YourView } from '@scit-scat/engine';
import type { TableState } from '@scit-scat/protocol';
import type { GameConnection, Snapshot } from '../store/connection.ts';
import { ConnectionContext } from '../store/context.tsx';
import { AwayBanner } from './AwayBanner.tsx';
import { Card } from './Card.tsx';
import { Piles } from './Piles.tsx';
import { RoundResults } from './RoundResults.tsx';
import { Seats } from './Seats.tsx';
import { YourHand } from './YourHand.tsx';

afterEach(cleanup);

// jsdom doesn't implement <dialog>'s methods.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

const player = (id: string, name: string, extra: Partial<PlayerSummary> = {}): PlayerSummary => ({
  id,
  name,
  seat: 0,
  chips: 3,
  status: 'active',
  onGrace: false,
  cardCount: 3,
  isDealer: false,
  isCurrent: false,
  isKnocker: false,
  ...extra,
});

function view(you: Partial<YourView> | null, extra: Partial<GameView> = {}): GameView {
  return {
    version: 5,
    phase: 'awaitingDraw',
    roundNumber: 1,
    pot: 0,
    players: [player('me', 'Me'), player('bob', 'Bob', { isCurrent: true })],
    dealerId: 'bob',
    currentPlayerId: 'bob',
    knockerId: null,
    discardTop: { rank: 'K', suit: 'C' },
    discardCount: 1,
    stockCount: 40,
    lastRound: null,
    winnerId: null,
    cancelled: false,
    you: you && {
      id: 'me',
      seat: 0,
      status: 'active',
      hand: [
        { rank: 'A', suit: 'H' },
        { rank: '7', suit: 'H' },
        { rank: '2', suit: 'S' },
      ],
      score: 18,
      drawnCard: null,
      legalActions: [],
      ...you,
    },
    ...extra,
  };
}

/** A fake connection: records calls, never touches the network. */
function withConnection(ui: React.ReactNode) {
  const snapshot = { busy: false } as Snapshot;
  const connection = {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    drawDiscard: vi.fn(),
    drawStock: vi.fn(),
    knock: vi.fn(),
    discard: vi.fn(),
    kick: vi.fn(),
  };
  render(
    <ConnectionContext.Provider value={connection as unknown as GameConnection}>
      {ui}
    </ConnectionContext.Provider>,
  );
  return connection;
}

describe('Card', () => {
  it('has a spoken name and shows the suit in colour and symbol', () => {
    render(<Card card={{ rank: 'Q', suit: 'H' }} />);
    const card = screen.getByRole('img', { name: 'Queen of hearts' });
    expect(card.className).toContain('card--red');
    expect(card.textContent).toContain('♥');
  });
});

describe('YourHand', () => {
  it("shows whose turn it is when it isn't yours, with no move buttons", () => {
    withConnection(<YourHand game={view({})} />);
    expect(screen.getByText('Waiting for Bob…')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers Knock on your turn (you take a card by tapping a pile)', async () => {
    const connection = withConnection(
      <YourHand game={view({ legalActions: ['drawDiscard', 'drawStock', 'knock'] })} />,
    );
    expect(screen.getByText('Your turn')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Take/ })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Knock' }));
    expect(connection.knock).toHaveBeenCalledOnce();
  });

  it('hides Knock once someone has knocked', () => {
    withConnection(<YourHand game={view({ legalActions: ['drawDiscard', 'drawStock'] })} />);
    expect(screen.queryByRole('button', { name: 'Knock' })).toBeNull();
  });

  it('discards only after you pick a card and confirm', async () => {
    const hand = [
      { rank: 'A', suit: 'H' },
      { rank: '7', suit: 'H' },
      { rank: '2', suit: 'S' },
      { rank: '9', suit: 'H' },
    ] as const;
    const connection = withConnection(
      <YourHand
        game={view(
          { legalActions: ['discard'], hand: [...hand], drawnCard: hand[3] },
          { phase: 'awaitingDiscard' },
        )}
      />,
    );
    const confirm = screen.getByRole('button', { name: 'Tap a card above' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    // Every card you could throw away wears the "you can tap this" style.
    for (const card of screen.getAllByRole('button', { name: / of / })) {
      expect(card.className).toContain('card--selectable');
    }
    expect(screen.getByRole('button', { name: '9 of hearts' }).textContent).toContain('new');

    await userEvent.click(screen.getByRole('button', { name: '2 of spades' }));
    expect(connection.discard).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Throw away 2♠' }));
    expect(connection.discard).toHaveBeenCalledWith({ rank: '2', suit: 'S' });
  });

  it('tells players who are out that they can watch', () => {
    withConnection(<YourHand game={view({ status: 'eliminated', hand: [] })} />);
    expect(screen.getByText(/You're out of this game/)).toBeTruthy();
  });
});

describe('Piles', () => {
  const yourTurn = (legalActions: YourView['legalActions'], extra: Partial<GameView> = {}) =>
    view({ legalActions }, extra);

  it('on your turn, both piles are tappable and say what to do', async () => {
    const connection = withConnection(
      <Piles game={yourTurn(['drawDiscard', 'drawStock', 'knock'])} />,
    );
    const unplayed = screen.getByRole('button', { name: 'Take unplayed card' });
    const discard = screen.getByRole('button', { name: 'Take discard (K♣)' });
    expect(unplayed.className).toContain('card--selectable');
    expect(discard.className).toContain('card--selectable');
    expect(screen.getByText('Select a card or knock')).toBeTruthy();
    expect(screen.queryByText('Take')).toBeNull(); // no separate Take buttons

    await userEvent.click(unplayed);
    expect(connection.drawStock).toHaveBeenCalledOnce();
    await userEvent.click(discard);
    expect(connection.drawDiscard).toHaveBeenCalledOnce();
  });

  it('once someone has knocked, the prompt drops "or knock"', () => {
    withConnection(<Piles game={yourTurn(['drawDiscard', 'drawStock'])} />);
    expect(screen.getByText('Select a card')).toBeTruthy();
    expect(screen.queryByText('Select a card or knock')).toBeNull();
  });

  it("when it isn't your turn, the piles are just pictures", () => {
    withConnection(<Piles game={view({})} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('img', { name: 'Unplayed pile, 40 cards' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'King of clubs' })).toBeTruthy();
    expect(screen.queryByText(/Select a card/)).toBeNull();
  });

  it('an empty discard pile (just after a reshuffle) is not tappable', () => {
    withConnection(
      <Piles
        game={yourTurn(['drawDiscard', 'drawStock'], { discardTop: null, discardCount: 0 })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Take unplayed card' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Take discard/ })).toBeNull();
    expect(screen.getByRole('img', { name: 'Discard pile is empty' })).toBeTruthy();
  });
});

describe('Seats', () => {
  it('lists everyone from your left round to you, with chips, Grace, dealer, and knock', () => {
    const game = view(null, {
      players: [
        player('me', 'Me'),
        player('b', 'Bob', { chips: 0, onGrace: true, isDealer: true }),
        player('c', 'Cy', { isKnocker: true, isCurrent: true }),
        player('d', 'Di', { status: 'eliminated', chips: 0 }),
      ],
    });
    render(
      <Seats
        game={game}
        meId="me"
        members={[
          { id: 'me', name: 'Me', connected: true, bot: false },
          { id: 'b', name: 'Bob', connected: false, bot: false },
          { id: 'c', name: 'Cy', connected: true, bot: false },
          { id: 'd', name: 'Di', connected: true, bot: false },
        ]}
      />,
    );
    const seats = screen.getAllByRole('listitem');
    expect(seats.map((s) => s.textContent)).toEqual([
      'BobGraceD',
      'Cy●●●knocked',
      'DiOut',
      'You●●●',
    ]);
    expect(seats[3]?.className).toContain('seat--you');
    expect(seats[1]?.getAttribute('aria-current')).toBe('step');
    expect(screen.getByLabelText('disconnected')).toBeTruthy();
  });
});

describe('RoundResults', () => {
  it('shows every hand and score, marking who paid and who is out', () => {
    const game = view(null, {
      phase: 'awaitingDeal',
      players: [player('a', 'Ann'), player('b', 'Bob'), player('c', 'Cy')],
      lastRound: {
        roundNumber: 3,
        endReason: 'knock',
        dealtScitScat: false,
        scitScatPlayerIds: [],
        hands: [
          {
            playerId: 'a',
            hand: [
              { rank: 'A', suit: 'S' },
              { rank: 'K', suit: 'S' },
              { rank: '2', suit: 'H' },
            ],
            score: 21,
          },
          {
            playerId: 'b',
            hand: [
              { rank: '2', suit: 'S' },
              { rank: '3', suit: 'D' },
              { rank: '4', suit: 'C' },
            ],
            score: 4,
          },
          {
            playerId: 'c',
            hand: [
              { rank: '2', suit: 'D' },
              { rank: '3', suit: 'C' },
              { rank: '4', suit: 'H' },
            ],
            score: 4,
          },
        ],
        loserIds: ['b', 'c'],
        paidIds: ['b'],
        eliminatedIds: ['c'],
        doOver: false,
      },
    });
    render(<RoundResults game={game} />);
    expect(screen.getByRole('heading', { name: 'Round 3 results' })).toBeTruthy();
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.className).not.toContain('lost');
    expect(rows[1]?.textContent).toContain('−1 chip');
    expect(rows[2]?.textContent).toContain('Out');
    expect(rows[2]?.className).toContain('results__row--lost');
  });
});

describe('AwayBanner (decision 21)', () => {
  const table = (bobConnected: boolean, youAreCreator = false) =>
    ({
      youAreCreator,
      members: [
        { id: 'me', name: 'Me', connected: true },
        { id: 'bob', name: 'Bob', connected: bobConnected },
      ],
    }) as TableState;

  it('says who play is waiting for when they are disconnected', () => {
    withConnection(<AwayBanner table={table(false)} game={view({})} />);
    expect(screen.getByRole('status').textContent).toContain('Waiting for Bob (disconnected)');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('shows nothing while they are connected', () => {
    withConnection(<AwayBanner table={table(true)} game={view({})} />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows nothing between rounds (the auto-deal covers an absent dealer)', () => {
    withConnection(<AwayBanner table={table(false)} game={view({}, { phase: 'awaitingDeal' })} />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('lets the host remove them, after confirming', async () => {
    const connection = withConnection(<AwayBanner table={table(false, true)} game={view({})} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(connection.kick).not.toHaveBeenCalled();
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove', hidden: true }).at(-1)!);
    expect(connection.kick).toHaveBeenCalledWith('bob');
  });
});
