import type { FeedEntry } from '../store/feed.ts';
import { useMe } from '../store/context.tsx';

/** The most recent public moves and chat messages, newest first. */
export function ActionFeed({ feed }: { feed: FeedEntry[] }) {
  const me = useMe();
  if (feed.length === 0) return null;
  return (
    <section className="feed" aria-label="What's happened">
      <ol className="feed__list" role="log">
        {[...feed].reverse().map((entry) => (
          <li key={entry.id} className={`feed__item feed__item--${entry.tone}`}>
            {entry.from && (
              <strong className="feed__from">
                {entry.from.id === me.id ? 'You' : entry.from.name}:{' '}
              </strong>
            )}
            {entry.text}
          </li>
        ))}
      </ol>
    </section>
  );
}
