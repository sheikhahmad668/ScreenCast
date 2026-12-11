import { execSync } from 'node:child_process';
import path from 'node:path';
import { Client } from 'pg';

/**
 * Recreates a dedicated, disposable test database schema, then migrates + seeds it.
 * Refuses to run unless the database name ends with "_test".
 */
export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://screencast:screencast@localhost:5432/screencast_test';
  const dbName = new URL(url).pathname.slice(1);
  if (!dbName.endsWith('_test')) throw new Error(`Refusing to wipe "${dbName}": test database names must end with _test`);
  const c = new Client({ connectionString: url });
  await c.connect();
  await c.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await c.end();
  const cwd = path.resolve(__dirname, '../../../packages/database');
  const env = { ...process.env, DATABASE_URL: url };
  execSync('npx prisma migrate deploy', { cwd, env, stdio: 'ignore' });
  execSync('npx tsx prisma/seed.ts', { cwd, env, stdio: 'ignore' });
}
