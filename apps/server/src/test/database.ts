import { clearDatabase } from '../db/reset.ts';

/** The Postgres database used by tests. It is wiped between tests. */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://scitscat:scitscat@localhost:5432/scitscat_test';

/**
 * Every test server shuffles the same way, so tests see the same hands on every run. With random
 * hands, a Scit Scat now and then ends a round before a test has made its move.
 */
export const TEST_SEED = Number(process.env.TEST_SEED ?? 1);

/** Delete every row. Refuses to touch a database whose name doesn't end in "_test". */
export async function resetDatabase(url = TEST_DATABASE_URL): Promise<void> {
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`Refusing to wipe "${name}": not a test database`);
  await clearDatabase(url);
}
