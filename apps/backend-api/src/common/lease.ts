import type { PrismaClient } from '@screencast/database';

/**
 * Acquires (or renews) a named lease so that a singleton job runs on exactly one replica at a time,
 * whether the job lives in API instances or in background workers. Returns true when `holder`
 * owns the lease until `ttlMs` from now.
 */
export async function acquireLease(db: PrismaClient, name: string, holder: string, ttlMs: number) {
  const rows = await db.$queryRaw<{ holder: string }[]>`
    INSERT INTO job_leases (name, holder, expires_at) VALUES (${name}, ${holder}, now() + (${ttlMs}::int * interval '1 millisecond'))
    ON CONFLICT (name) DO UPDATE SET holder = EXCLUDED.holder, expires_at = EXCLUDED.expires_at
    WHERE job_leases.expires_at < now() OR job_leases.holder = EXCLUDED.holder
    RETURNING holder`;
  return rows.length === 1 && rows[0].holder === holder;
}
