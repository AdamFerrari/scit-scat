import postgres from 'postgres';

/** Everything people do at tables. */
const GAME_TABLES = ['tables', 'table_players', 'games', 'game_events', 'chat_messages'];
/** Accounts and sign-ins. */
const USER_TABLES = ['users', 'sessions'];

/**
 * Delete rows from the database. With `keepUsers`, only tables and games go: accounts, roles and
 * sign-ins stay. Callers decide which databases it's safe to run against.
 */
export async function clearDatabase(url: string, { keepUsers = false } = {}): Promise<void> {
  const names = keepUsers ? GAME_TABLES : [...USER_TABLES, ...GAME_TABLES];
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(`truncate ${names.join(', ')} cascade`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}
