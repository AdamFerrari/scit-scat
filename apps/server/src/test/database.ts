import postgres from 'postgres';

/** The Postgres database used by tests. It is wiped between tests. */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://scitscat:scitscat@localhost:5432/scitscat_test';

/** Delete every row. Refuses to touch a database whose name doesn't end in "_test". */
export async function resetDatabase(url = TEST_DATABASE_URL): Promise<void> {
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`Refusing to wipe "${name}": not a test database`);
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql`truncate users, sessions, tables, table_players, games, game_events cascade`;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
