// The server for the browser tests: the real one, on an empty test database, but with a fixed
// shuffle so every run plays out the same way. (At random, a dealt Scit Scat now and then ends a
// round before a test can make its move.)
import { seededRng } from '@scit-scat/engine';
import { buildApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import { runMigrations } from '../db/migrate.ts';
import { resetDatabase, TEST_SEED } from './database.ts';

const config = loadConfig();
await runMigrations(config.DATABASE_URL);
await resetDatabase(config.DATABASE_URL);
const app = await buildApp(config, { rng: seededRng(TEST_SEED) });
await app.listen({ host: config.HOST, port: config.PORT });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
