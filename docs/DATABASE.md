# Database

PostgreSQL 16, Prisma 7 (`packages/database/prisma/schema.prisma`, the source of truth). 39 tables (plus Prisma's migration table).

## Conventions

* UUID primary keys (`devices.seq` is an extra global sequence used for the human-readable `SCR-00000001` id).
* `organization_id` on every tenant-owned row. Every query in the API filters by the caller's organization.
* `created_at` / `updated_at` (timestamptz, UTC). Display time zone is chosen in the UI.
* Soft delete (`deleted_at`) on users, organizations, devices, groups, video sources, playlists.
* Secrets are never stored in clear: passwords (Argon2id), refresh tokens, device credentials and pairing codes (HMAC-SHA256 with a server pepper).
* No video files or media URLs extracted from providers are stored: only the canonical public link and official metadata.

## Tables

| Area | Tables |
|---|---|
| Identity and tenancy | users (incl. encrypted MFA secret, hashed recovery codes), organizations, organization_members, roles, permissions, role_permissions, user_sessions, user_invitations, api_keys |
| Devices | devices, device_credentials, device_pairing_codes, device_status (hot presence/playback), device_groups (nested), device_group_members, device_tags, device_tag_assignments, device_capabilities, device_health_reports |
| Video and broadcasts | video_sources, playlists, playlist_items, broadcasts, broadcast_targets, broadcast_commands, command_acknowledgements, playback_sessions, playback_events, schedules, schedule_assignments |
| Operations | notifications, audit_logs, system_errors, provider_status, organization_settings, subscription_plans, subscriptions, invoices, job_leases (single-runner background jobs) |

```mermaid
erDiagram
  organizations ||--o{ organization_members : has
  users ||--o{ organization_members : joins
  roles ||--o{ organization_members : grants
  roles ||--o{ role_permissions : has
  organizations ||--o{ devices : owns
  devices ||--|| device_status : "live state"
  devices ||--o{ device_credentials : authenticates
  organizations ||--o{ broadcasts : runs
  video_sources ||--o{ broadcasts : plays
  broadcasts ||--o{ broadcast_targets : targets
  devices ||--o{ broadcast_targets : assigned
  broadcasts ||--o{ broadcast_commands : issues
  broadcast_commands ||--o{ command_acknowledgements : "acked by devices"
  devices ||--o{ playback_events : reports
```

## Important indexes

* `device_status (organization_id, connection)`, `(organization_id, playback_state)`, `(connection, last_heartbeat_at)` for dashboards and the stale sweeper.
* `broadcast_targets (broadcast_id, state)`, `(device_id, state)` and unique `(broadcast_id, device_id)`.
* `command_acknowledgements` unique `(command_id, device_id, status)`: makes ack ingestion idempotent.
* `broadcasts (status, scheduled_start_at)` / `(status, scheduled_end_at)` for the scheduler.
* `schedules.last_occurrence_key`: claimed with a conditional update so each recurring occurrence starts exactly once even with several workers.
* `device_status.playlist_index` / `fallback_active`: what each screen reports it is showing.

## Retention (enforced hourly by the worker's retention job)

| Data | Retention |
|---|---|
| playback_events | `TELEMETRY_RETENTION_DAYS` (default 90) |
| device_health_reports | `TELEMETRY_RETENTION_DAYS` (default 90) |
| broadcast_commands and their command_acknowledgements | `TELEMETRY_RETENTION_DAYS` after the command expired |
| pairing codes past their expiry | marked EXPIRED |
| audit_logs | kept (no automatic deletion yet) |

Deletes run in batches under a lease, so only one worker does it and large tables are not locked for long.

## Migrations

```bash
pnpm db:migrate:dev       # create a migration in development (prisma migrate dev)
pnpm db:migrate           # apply migrations (prisma migrate deploy), used in CI/CD and Docker
pnpm db:seed              # roles, permissions, plans, provider rows (idempotent)
```

Safe-migration rules: additive first (new nullable column, backfill, then constrain), never drop in the same release that stops using a column, take a snapshot before production migrations.

## Backup and restore

* Managed PostgreSQL (e.g. Amazon RDS) with automated daily snapshots and point-in-time recovery (7-35 days), encrypted with KMS.
* Self-hosted: `pg_dump -Fc screencast > backup.dump` nightly to encrypted object storage; restore with `pg_restore -d screencast backup.dump`.
* Test a restore at least quarterly. Redis holds no durable data (presence and fan-out only).
