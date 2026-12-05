import type { FeedEntry } from '../store/feed.ts';

/** The most recent public moves, newest first. */
export function ActionFeed({ feed }: { feed: FeedEntry[] }) {
  if (feed.length === 0) return null;
  return (
    <section className="feed" aria-label="What's happened">
      <ol className="feed__list" role="log">
        {[...feed].reverse().map((entry) => (
          <li key={entry.id} className={`feed__item feed__item--${entry.tone}`}>
            {entry.text}
          </li>
        ))}
      </ol>
    </section>
  );
}
