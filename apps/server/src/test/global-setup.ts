import { runMigrations } from '../db/migrate.ts';
import { TEST_DATABASE_URL } from './database.ts';

/** Bring the test database's schema up to date once before the server tests run. */
export default async function setup(): Promise<void> {
  await runMigrations(TEST_DATABASE_URL);
}
