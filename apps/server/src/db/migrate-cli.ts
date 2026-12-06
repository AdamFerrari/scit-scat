// `pnpm db:migrate`: apply pending migrations to DATABASE_URL.
import { runMigrations } from './migrate.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (see .env.example)');
  process.exit(2);
}
await runMigrations(url);
console.log('Migrations applied.');
