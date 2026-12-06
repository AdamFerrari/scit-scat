import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.ts';

export interface Database {
  db: ReturnType<typeof drizzle<typeof schema>>;
  close: () => Promise<void>;
  /** Check the database answers (for the readiness probe). */
  ping: () => Promise<void>;
}

export function connectDatabase(url: string): Database {
  const sql = postgres(url, { max: 10, onnotice: () => {} });
  return {
    db: drizzle(sql, { schema }),
    close: () => sql.end({ timeout: 5 }),
    ping: async () => {
      await sql`select 1`;
    },
  };
}

export type Db = Database['db'];
