import type { TableState } from '@scit-scat/protocol';
import { useConnection } from '../store/context.tsx';
import { RoundResults } from './RoundResults.tsx';

/** The game has ended: a winner, or cancelled. */
export function GameOver({ table }: { table: TableState }) {
  const connection = useConnection();
  const game = table.game;
  const winner = game?.players.find((p) => p.id === game.winnerId);
  const you = game?.you;

  let heading = 'The game was cancelled';
  if (table.status === 'cancelled' && !game) heading = 'The host closed this table';
  if (winner) heading = winner.id === you?.id ? 'You win! 🏆' : `${winner.name} wins! 🏆`;

  return (
    <section className="panel game-over" aria-label="Game over">
      <h2 className="game-over__heading">{heading}</h2>
      {winner && (
        <p>
          {winner.name} finishes with {winner.chips} chip{winner.chips === 1 ? '' : 's'}, the whole
          pot.
        </p>
      )}
      {game && <RoundResults game={game} />}
      <button
        type="button"
        className="button button--primary"
        onClick={() => void connection.leave()}
      >
        Back to start
      </button>
    </section>
  );
}
