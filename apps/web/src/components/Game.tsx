import type { TableState } from '@scit-scat/protocol';
import { useConnection, useMe, useSnapshot } from '../store/context.tsx';
import { ActionFeed } from './ActionFeed.tsx';
import { AwayBanner } from './AwayBanner.tsx';
import { ChatBox } from './ChatBox.tsx';
import { DealPrompt } from './DealPrompt.tsx';
import { GameOver } from './GameOver.tsx';
import { Piles } from './Piles.tsx';
import { RoundResults } from './RoundResults.tsx';
import { ScitScatOverlay } from './ScitScatOverlay.tsx';
import { Seats } from './Seats.tsx';
import { TableMenu } from './TableMenu.tsx';
import { HelpLink, Logo, TopBar } from './TopBar.tsx';
import { YourHand } from './YourHand.tsx';

/** The table during play (and after it ends). */
export function Game({ table }: { table: TableState }) {
  const connection = useConnection();
  const { feed, announcement } = useSnapshot();
  const me = useMe();
  const game = table.game;
  const over = table.status === 'finished' || table.status === 'cancelled';

  if (!game || over) {
    return (
      <main className="screen">
        <TopBar />
        <GameOver table={table} />
        {!table.singlePlayer && <ChatBox />}
        <ActionFeed feed={feed} />
      </main>
    );
  }

  const knocker = game.players.find((p) => p.id === game.knockerId);
  const betweenRounds = game.phase === 'awaitingDeal';

  return (
    <main className="screen game">
      <header className="game__bar">
        <div className="game__title">
          <p className="game__table">{table.name}</p>
          <p className="muted">
            {game.roundNumber > 0 ? `Round ${game.roundNumber}` : 'Starting'} · Pot{' '}
            <strong aria-label={`${game.pot} chips in the pot`}>{game.pot}</strong>
          </p>
        </div>
        <div className="game__brand">
          <span className="logo">
            <Logo />
          </span>
          <HelpLink />
        </div>
        <TableMenu table={table} />
      </header>

      <Seats game={game} members={table.members} meId={me.id} />

      <AwayBanner table={table} game={game} />

      {knocker && (
        <p className="banner banner--knock" role="status">
          {knocker.id === me.id ? 'You' : knocker.name} knocked — last turn for everyone else!
        </p>
      )}

      <section className="felt" aria-label="Table">
        {betweenRounds ? (
          <>
            <RoundResults game={game} />
            <DealPrompt
              game={game}
              autoDealAt={table.autoDealAt}
              singlePlayer={table.singlePlayer}
            />
          </>
        ) : (
          <Piles game={game} />
        )}
      </section>

      {!betweenRounds && <YourHand key={game.version} game={game} />}

      {!table.singlePlayer && <ChatBox />}
      <ActionFeed feed={feed} />

      {announcement && (
        <ScitScatOverlay announcement={announcement} onDismiss={connection.dismissAnnouncement} />
      )}
    </main>
  );
}
