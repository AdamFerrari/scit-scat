// `pnpm db:reset-dev [--keep-users]`: empty the local development database.
import { parseArgs } from 'node:util';
import { clearDatabase } from './reset.ts';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

let keepUsers: boolean;
try {
  const { values } = parseArgs({ options: { 'keep-users': { type: 'boolean', default: false } } });
  keepUsers = values['keep-users'];
} catch (error) {
  console.error(`${(error as Error).message}\nUsage: pnpm db:reset-dev [--keep-users]`);
  process.exit(2);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (see .env.example)');
  process.exit(2);
}
// Guard against wiping anything real: development only, and only a database on this machine.
const { hostname, pathname } = new URL(url);
if (process.env.NODE_ENV === 'production' || !LOCAL_HOSTS.has(hostname)) {
  console.error(`Refusing to reset ${hostname}${pathname}: only a local development database.`);
  process.exit(2);
}

await clearDatabase(url, { keepUsers });
console.log(
  keepUsers
    ? `Cleared tables and games from ${pathname.slice(1)}; users, roles and sign-ins kept.`
    : `Cleared everything from ${pathname.slice(1)}, including users: everyone signs in again.`,
);
console.log('Restart the dev server if it was running, or it will save its tables back.');
