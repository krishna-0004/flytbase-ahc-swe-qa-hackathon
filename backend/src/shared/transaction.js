/**
 * Creates a transaction helper bound to a Drizzle database handle.
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase<any>} db
 * @returns {<T>(fn: (tx: any) => Promise<T>) => Promise<T>}
 */
export function createTransactionRunner(db) {
  return async function withTransaction(fn) {
    return db.transaction(async (tx) => fn(tx));
  };
}
