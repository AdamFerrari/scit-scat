// Migrate and wipe the test database (used before the end-to-end tests start the server).
import { runMigrations } from '../db/migrate.ts';
import { resetDatabase, TEST_DATABASE_URL } from './database.ts';

const url = process.env.DATABASE_URL ?? TEST_DATABASE_URL;
await runMigrations(url);
await resetDatabase(url);
console.log('Test database migrated and reset.');
