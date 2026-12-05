import type { Card as CardType } from '@scit-scat/engine';

const SUIT_SYMBOL = { S: '♠', H: '♥', D: '♦', C: '♣' } as const;
const SUIT_NAME = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' } as const;
const RANK_NAME: Record<string, string> = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' };

export function cardLabel(card: CardType): string {
  return `${RANK_NAME[card.rank] ?? card.rank} of ${SUIT_NAME[card.suit]}`;
}

export function shortLabel(card: CardType): string {
  return `${card.rank}${SUIT_SYMBOL[card.suit]}`;
}

interface CardProps {
  card: CardType;
  size?: 'normal' | 'small';
  selected?: boolean;
  /** The card just drawn this turn. */
  isNew?: boolean;
  onSelect?: () => void;
  disabled?: boolean;
}

/** A face-up card. Suits are shown with both colour and symbol. */
export function Card({ card, size = 'normal', selected, isNew, onSelect, disabled }: CardProps) {
  const red = card.suit === 'H' || card.suit === 'D';
  const className = [
    'card',
    size === 'small' && 'card--small',
    red ? 'card--red' : 'card--black',
    selected && 'card--selected',
    isNew && 'card--new',
  ]
    .filter(Boolean)
    .join(' ');
  const face =
    size === 'small' ? (
      <span className="card__mini">
        {card.rank}
        <span aria-hidden="true">{SUIT_SYMBOL[card.suit]}</span>
      </span>
    ) : (
      <>
        <span className="card__corner">
          {card.rank}
          <span aria-hidden="true">{SUIT_SYMBOL[card.suit]}</span>
        </span>
        <span className="card__pip" aria-hidden="true">
          {SUIT_SYMBOL[card.suit]}
        </span>
        {isNew && <span className="card__badge">new</span>}
      </>
    );

  if (!onSelect) {
    return (
      <span className={className} role="img" aria-label={cardLabel(card)}>
        {face}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={className}
      aria-label={cardLabel(card)}
      aria-pressed={selected}
      onClick={onSelect}
      disabled={disabled}
    >
      {face}
    </button>
  );
}

/** A face-down card, e.g. the unplayed pile. */
export function CardBack({ label, size = 'normal' }: { label: string; size?: 'normal' | 'small' }) {
  return (
    <span
      className={`card card--back${size === 'small' ? ' card--small' : ''}`}
      role="img"
      aria-label={label}
    />
  );
}
