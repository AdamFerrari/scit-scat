import type { GameView, PlayerSummary } from '@scit-scat/engine';
import type { TableMember } from '@scit-scat/protocol';

function Chips({ player }: { player: PlayerSummary }) {
  if (player.status !== 'active') {
    const label = { eliminated: 'Out', resigned: 'Resigned', kicked: 'Removed', active: '' }[
      player.status
    ];
    return <span className="seat__out">{label}</span>;
  }
  if (player.onGrace) return <span className="tag tag--grace">Grace</span>;
  return (
    <span className="seat__chips" aria-label={`${player.chips} chips`}>
      {'●'.repeat(player.chips)}
    </span>
  );
}

/**
 * Every player in turn order, starting from the player on your left and ending with you. Shows
 * chips or Grace, the dealer, whose turn it is, who knocked, who is disconnected, and who is a bot.
 */
export function Seats({
  game,
  members,
  meId,
}: {
  game: GameView;
  members: TableMember[];
  meId: string;
}) {
  const mySeat = game.players.findIndex((p) => p.id === meId);
  const ordered =
    mySeat === -1
      ? game.players
      : [...game.players.slice(mySeat + 1), ...game.players.slice(0, mySeat + 1)];
  const bots = new Set(members.filter((m) => m.bot).map((m) => m.id));
  const connected = new Map(members.map((m) => [m.id, m.connected]));

  return (
    <ol className="seats" aria-label="Players">
      {ordered.map((p) => {
        const away = connected.get(p.id) !== true && p.status === 'active';
        const isMe = p.id === meId;
        const classes = [
          'seat',
          isMe && 'seat--you',
          p.isCurrent && 'seat--turn',
          p.status !== 'active' && 'seat--out',
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <li key={p.id} className={classes} aria-current={p.isCurrent ? 'step' : undefined}>
            <span className="seat__name">
              {away && (
                <span
                  className="presence presence--off"
                  aria-label="disconnected"
                  title="Disconnected"
                />
              )}
              {bots.has(p.id) && (
                <span className="seat__bot" role="img" aria-label="bot" title="Bot">
                  🤖
                </span>
              )}
              {isMe ? 'You' : p.name}
            </span>
            <span className="seat__badges">
              <Chips player={p} />
              {p.isDealer && (
                <span className="tag tag--dealer" title="Dealer">
                  D
                </span>
              )}
              {p.isKnocker && <span className="tag tag--knock">knocked</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
