/**
 * Acquires a PostgreSQL transaction-scoped advisory lock using `pg_advisory_xact_lock(hashtext(...))`.
 * Automatically released when the surrounding `$transaction` commits or rolls back.
 */
export async function acquireAdvisoryLock(tx: any, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/**
 * Acquires multiple transaction-scoped advisory locks in deterministic sorted order to prevent deadlocks.
 */
export async function acquireAdvisoryLocks(tx: any, keys: string[]): Promise<void> {
  const sortedKeys = Array.from(new Set(keys.filter(Boolean))).sort();
  for (const key of sortedKeys) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }
}
