import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

const { Pool } = pg;

/**
 * Creates a PostgreSQL connection pool and Drizzle database handle.
 * @param {string} connectionString PostgreSQL connection URL.
 * @returns {{ pool: import('pg').Pool, db: import('drizzle-orm/node-postgres').NodePgDatabase<typeof schema>, close: () => Promise<void> }}
 */
export function createDb(connectionString) {
  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema });
  return {
    pool,
    db,
    close: () => pool.end(),
  };
}

export { schema };
