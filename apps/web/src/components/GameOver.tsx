import type { TableState } from '@scit-scat/protocol';
import { useConnection, useSnapshot } from '../store/context.tsx';
import { RoundResults } from './RoundResults.tsx';

/** The game has ended: a winner, cancelled, or (in single player) you were knocked out. */
export function GameOver({ table }: { table: TableState }) {
  const connection = useConnection();
  const { busy } = useSnapshot();
  const game = table.game;
  const winner = game?.players.find((p) => p.id === game.winnerId);
  const you = game?.you;

  let heading = 'The game was cancelled';
  if (table.status === 'cancelled' && !game) heading = 'The host closed this table';
  if (winner) heading = winner.id === you?.id ? 'You win! 🏆' : `${winner.name} wins! 🏆`;
  if (table.singlePlayer && you?.status === 'eliminated') heading = 'You were knocked out';

  return (
    <section className="panel game-over" aria-label="Game over">
      <h2 className="game-over__heading">{heading}</h2>
      {winner && (
        <p>
          {winner.id === you?.id ? 'You finish' : `${winner.name} finishes`} with {winner.chips}{' '}
          chip{winner.chips === 1 ? '' : 's'}, the whole pot.
        </p>
      )}
      {game && <RoundResults game={game} />}
      {table.singlePlayer && game && (
        <button
          type="button"
          className="button button--primary"
          disabled={busy}
          onClick={() => void connection.startSolo(game.players.length - 1)}
        >
          Play again
        </button>
      )}
      <button
        type="button"
        className={`button ${table.singlePlayer ? 'button--secondary' : 'button--primary'}`}
        disabled={busy}
        onClick={() => void connection.leave()}
      >
        Back to start
      </button>
    </section>
  );
}
