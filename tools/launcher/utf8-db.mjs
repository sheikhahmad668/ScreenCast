/**
 * Keeps the local database in UTF-8.
 *
 * On Windows, embedded PostgreSQL used to initialise the cluster with the system code page
 * (for example WIN1252). Such a database rejects emoji, Urdu, Arabic, Chinese and other text, so
 * saving a broadcast whose video title contains one of them failed with error 22P05.
 *
 * convertIfNeeded() is called after the server starts. If the "screencast" database is not UTF-8,
 * it is renamed to a dated backup (kept, never deleted) and a fresh UTF-8 "screencast" database is
 * created. copyData() then copies every row from the backup once the new schema is migrated and
 * before reference data is seeded, so accounts, screens and history are preserved.
 */
import { createRequire } from 'node:module';

export async function convertIfNeeded({ root, port, password }) {
  const pg = createRequire(`${root}/package.json`)('pg');
  const admin = new pg.Client({ host: '127.0.0.1', port, user: 'screencast', password, database: 'postgres' });
  await admin.connect();
  try {
    const r = await admin.query("SELECT pg_encoding_to_char(encoding) AS enc FROM pg_database WHERE datname = 'screencast'");
    if (!r.rows.length) {
      await admin.query("CREATE DATABASE screencast ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C'");
      return null;
    }
    if (r.rows[0].enc === 'UTF8') return null;
    const backup = `screencast_${r.rows[0].enc.toLowerCase()}_backup_${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}`;
    await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'screencast' AND pid <> pg_backend_pid()");
    await admin.query(`ALTER DATABASE screencast RENAME TO ${backup}`);
    await admin.query("CREATE DATABASE screencast ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C'");
    return backup;
  } finally {
    await admin.end();
  }
}

/** Copies all rows of every public table (except Prisma's migration history) from `backup`. */
export async function copyData({ root, port, password, backup }) {
  const pg = createRequire(`${root}/package.json`)('pg');
  const conn = (database) => new pg.Client({ host: '127.0.0.1', port, user: 'screencast', password, database });
  const src = conn(backup);
  const dst = conn('screencast');
  await src.connect();
  await dst.connect();
  let rows = 0;
  try {
    const tables = (await src.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename",
    )).rows.map((r) => r.tablename);
    await dst.query('BEGIN');
    await dst.query('SET LOCAL session_replication_role = replica'); // skip FK checks while copying in any order
    const present = new Set((await dst.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rows.map((r) => r.tablename));
    const copy = tables.filter((t) => present.has(t));
    // Empty every target table up front, in one statement: a per-table TRUNCATE ... CASCADE would
    // also empty tables that were already copied.
    if (copy.length) await dst.query(`TRUNCATE ${copy.map((t) => `"${t}"`).join(', ')}`);
    for (const t of copy) {
      // Copy in pages through JSON, which keeps every column type intact.
      for (let offset = 0; ; offset += 5000) {
        const page = await src.query(`SELECT row_to_json(x) AS j FROM (SELECT * FROM "${t}" ORDER BY ctid LIMIT 5000 OFFSET ${offset}) x`);
        if (!page.rows.length) break;
        await dst.query(`INSERT INTO "${t}" SELECT * FROM json_populate_recordset(NULL::"${t}", $1::json)`, [JSON.stringify(page.rows.map((r) => r.j))]);
        rows += page.rows.length;
      }
    }
    // Move serial/identity sequences past the copied rows.
    const seqs = await dst.query(`
      SELECT s.relname AS seq, t.relname AS tbl, a.attname AS col
      FROM pg_class s JOIN pg_depend d ON d.objid = s.oid
      JOIN pg_class t ON t.oid = d.refobjid JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = d.refobjsubid
      JOIN pg_namespace n ON n.oid = s.relnamespace
      WHERE s.relkind = 'S' AND n.nspname = 'public'`);
    for (const { seq, tbl, col } of seqs.rows) {
      await dst.query(`SELECT setval('"${seq}"', GREATEST((SELECT MAX("${col}") FROM "${tbl}"), 1))`);
    }
    await dst.query('COMMIT');
  } catch (e) {
    await dst.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await src.end();
    await dst.end();
  }
  return rows;
}
