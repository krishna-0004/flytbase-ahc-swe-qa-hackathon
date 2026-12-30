import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './index.js';

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');

/**
 * Runs pending Drizzle SQL migrations against the provided database handle.
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase<any>} db
 */
export async function runMigrations(db) {
  await migrate(db, { migrationsFolder });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL ?? 'postgresql://cockpit:cockpit@localhost:5432/cockpit';
  const handle = createDb(url);
  try {
    await runMigrations(handle.db);
    console.log('[db] migrations applied');
  } finally {
    await handle.close();
  }
}
