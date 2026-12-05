import { useEffect } from 'react';
import type { Announcement } from '../store/feed.ts';
import { Card } from './Card.tsx';

/** Full-screen "Scit Scat!" announcement shown to everyone, with the winning hand. */
export function ScitScatOverlay({
  announcement,
  onDismiss,
}: {
  announcement: Announcement;
  onDismiss: () => void;
}) {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 6000);
    return () => clearTimeout(timer);
  }, [announcement.id, onDismiss]);

  return (
    <div className="overlay" role="alertdialog" aria-label="Scit Scat" aria-modal="true">
      <div className="overlay__content">
        <p className="overlay__shout">Scit Scat!</p>
        <p className="overlay__who">
          {announcement.playerNames.join(' and ')}
          {announcement.dealt ? ' got 31 on the deal' : ' got 31'}
        </p>
        {announcement.hands.map((h) => (
          <div key={h.playerId} className="overlay__hand">
            {h.hand.map((c) => (
              <Card key={`${c.rank}${c.suit}`} card={c} />
            ))}
          </div>
        ))}
        <p className="muted">
          {announcement.doOver ? 'Everyone has 31: nobody pays.' : 'Everyone else pays a chip.'}
        </p>
        <button type="button" className="button button--primary" onClick={onDismiss}>
          OK
        </button>
      </div>
    </div>
  );
}
