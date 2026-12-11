/**
 * LOAD-TEST ONLY: creates a dedicated organization "[LOAD TEST] <timestamp>" with N devices and
 * credentials directly in the database, writing device tokens to a local JSON file.
 * Never run against production. Requires DATABASE_URL and TOKEN_PEPPER (same values as the API).
 *
 *   node tests/load/seed-load-devices.mjs 1000 /tmp/load-devices.json
 */
import pg from 'pg';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { hash } from '@node-rs/argon2';

const n = Number(process.argv[2] ?? 100);
const out = process.argv[3] ?? '/tmp/load-devices.json';
const { DATABASE_URL, TOKEN_PEPPER } = process.env;
if (!DATABASE_URL || !TOKEN_PEPPER) throw new Error('DATABASE_URL and TOKEN_PEPPER are required');
if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed load-test devices in production');
const pepper = (v) => createHmac('sha256', TOKEN_PEPPER).update(v).digest('hex');

/** Builds "($1,$2),($3,$4)..." placeholder groups. */
function placeholders(rows, width, suffix = '') {
  return rows
    .map((_, r) => '(' + Array.from({ length: width }, (_, c) => '$' + (r * width + c + 1)).join(',') + suffix + ')')
    .join(',');
}

const CITIES = [
  ['Pakistan', 'Lahore', 31.52, 74.36], ['Pakistan', 'Karachi', 24.86, 67.0], ['Pakistan', 'Islamabad', 33.68, 73.05],
  ['United Arab Emirates', 'Dubai', 25.2, 55.27], ['Saudi Arabia', 'Riyadh', 24.71, 46.68], ['Turkey', 'Istanbul', 41.01, 28.98],
  ['United Kingdom', 'London', 51.51, -0.13], ['Germany', 'Berlin', 52.52, 13.4], ['France', 'Paris', 48.86, 2.35],
  ['United States', 'New York', 40.71, -74.01], ['United States', 'Los Angeles', 34.05, -118.24], ['Canada', 'Toronto', 43.65, -79.38],
  ['Brazil', 'São Paulo', -23.55, -46.63], ['Nigeria', 'Lagos', 6.52, 3.38], ['Egypt', 'Cairo', 30.04, 31.24],
  ['India', 'Mumbai', 19.08, 72.88], ['Japan', 'Tokyo', 35.68, 139.69], ['Singapore', 'Singapore', 1.35, 103.82],
  ['Australia', 'Sydney', -33.87, 151.21], ['South Africa', 'Johannesburg', -26.2, 28.05],
];

const db = new pg.Client({ connectionString: DATABASE_URL });
await db.connect();
const orgId = randomUUID();
const userId = randomUUID();
const email = `load-${Date.now()}@loadtest.invalid`;
const password = `Load-${randomBytes(6).toString('hex')}A1`;
await db.query('BEGIN');
await db.query('INSERT INTO organizations (id, name, slug, updated_at) VALUES ($1,$2,$3,now())', [orgId, `[LOAD TEST] ${new Date().toISOString()}`, `load-test-${Date.now()}`]);
await db.query('INSERT INTO organization_settings (id, organization_id, updated_at) VALUES ($1,$2,now())', [randomUUID(), orgId]);
await db.query("INSERT INTO users (id, email, name, password_hash, updated_at) VALUES ($1,$2,'Load Tester',$3,now())", [userId, email, await hash(password)]);
const role = await db.query("SELECT id FROM roles WHERE key='ORG_ADMIN' AND organization_id IS NULL");
await db.query('INSERT INTO organization_members (id, organization_id, user_id, role_id, updated_at) VALUES ($1,$2,$3,$4,now())', [randomUUID(), orgId, userId, role.rows[0].id]);
const devices = [];
for (let i = 0; i < n; i += 1000) {
  const batch = [];
  for (let j = i; j < Math.min(n, i + 1000); j++) batch.push({ id: randomUUID(), token: `scd_${randomBytes(32).toString('base64url')}`, j });
  await db.query(
    `INSERT INTO devices (id, organization_id, name, country, city, latitude, longitude, device_type, updated_at) VALUES ${placeholders(batch, 7, ",'load-sim',now()")}`,
    batch.flatMap((d) => {
      // Spread screens over many cities (small jitter so map markers do not stack exactly).
      const [country, city, lat, lng] = CITIES[d.j % CITIES.length];
      return [d.id, orgId, `Load device ${d.j}`, country, city, lat + (Math.random() - 0.5) * 0.2, lng + (Math.random() - 0.5) * 0.2];
    }),
  );
  await db.query(
    `INSERT INTO device_credentials (id, device_id, token_hash, prefix) VALUES ${placeholders(batch, 4)}`,
    batch.flatMap((d) => [randomUUID(), d.id, pepper(d.token), d.token.slice(0, 10)]),
  );
  await db.query(
    `INSERT INTO device_status (device_id, organization_id, updated_at) VALUES ${placeholders(batch, 2, ',now()')}`,
    batch.flatMap((d) => [d.id, orgId]),
  );
  devices.push(...batch.map((d) => ({ deviceId: d.id, token: d.token })));
}
await db.query('COMMIT');
await db.end();
writeFileSync(out, JSON.stringify({ organizationId: orgId, admin: { email, password }, devices }));
console.log(`Seeded ${n} load-test devices in org ${orgId}. Credentials written to ${out} (keep private, delete after use).`);
