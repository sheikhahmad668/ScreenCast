# ScreenCast Global Pro: architecture plan

## 1. What the system does

An administrator pastes a supported video link, selects authorized physical screens, and starts playback. Each screen loads the provider's **official embedded player** and streams the video **directly from the provider**. ScreenCast is a **control plane**: it sends small, expiring, device-addressed instructions over an authenticated channel and collects the screens' real playback reports. It never downloads, converts, stores or relays video.

```
                     ┌──────────────────────── control plane (ScreenCast) ────────────────────────┐
 Admin browser ──HTTPS──▶ admin-web (Next.js) ──/api/v1──▶ backend-api (NestJS)  ──▶ PostgreSQL
      ▲                                             │  REST + OpenAPI            ──▶ Redis (pub/sub, rooms)
      └──────WSS /realtime (namespace /admin)───────┤  Socket.IO gateway
                                                    │  scheduler, presence sweeper
 Screen (/player) ──WSS /realtime (namespace /device)┘
      │
      └──────────── video plane: HTTPS directly to the provider (e.g. YouTube IFrame player) ──────────▶ Provider CDN
```

Separation of planes means control-plane load scales with **number of screens and commands**, not with video bitrate.

## 2. Components (monorepo)

| Path | Role | Status |
|---|---|---|
| `apps/backend-api` | Modular NestJS API: REST, OpenAPI docs at `/api/docs`, Socket.IO gateways, batched device ingestion, cross-instance fan-out | Built |
| `apps/admin-web` | Next.js 16 App Router dashboard + public landing page, Tailwind CSS 4, TanStack Query, React Hook Form + Zod, Recharts, d3-geo map | Built |
| `apps/player-web` | Vite + React player served at `/player`, provider adapters, pairing UI, control loop with playlists, fallback, retry and watchdog | Built |
| Worker (`apps/backend-api/src/worker.ts`) | Scheduler (one-off and recurring), presence sweep, data retention; shares the domain module with the API; leases keep jobs single-runner | Built (`node dist/worker.js`) |
| `packages/shared-types` | Enums, permission matrix, versioned realtime message schemas, shared Zod API schemas (this package also covers the "validation" package from the spec) | built |
| `packages/provider-adapters` | URL identification/parsing (no network, SSRF-safe), capability matrix, common `PlayerAdapter` interface | built |
| `packages/database` | Prisma 7 schema, migrations, seed, typed client | built |
| `infrastructure/docker` | Dockerfiles, nginx gateway config | built |
| `infrastructure/terraform`, `infrastructure/monitoring` | AWS and observability IaC | Phase 3/4 (see READMEs) |
| `tests/e2e`, `tests/load` | Browser E2E script, control-plane load simulator | built |

The spec's `ui-components` and `authentication` packages are not separate packages yet: UI primitives live in `apps/admin-web/src/components/ui` and auth lives in the backend `auth` module, because each has exactly one consumer today. Extract them when a second consumer appears.

## 3. Backend modules (modular monolith)

Module boundaries match the target service split so modules can be extracted later without rewriting them.

| Spec module | Where | Notes |
|---|---|---|
| Authentication | `src/auth` | Argon2id, 15-min JWT access tokens, rotating refresh tokens (httpOnly, SameSite=Strict cookie) with reuse detection, account lockout |
| Organization | `src/organizations` | Current org + settings. Multi-org membership is modelled in the schema |
| User management / RBAC | `src/auth/access.service.ts`, `roles`/`permissions` tables | Six system roles seeded. Permission checks run on every request (global guard) |
| Device enrollment | `src/devices/pairing.service.ts` | One-time code → admin registration → **on-device approval** → credential issued once |
| Device registry | `src/devices/devices.service.ts` | Server-side filter/sort/pagination, CSV export (formula-injection safe), revoke, deactivate |
| Device presence | `src/realtime/presence.service.ts` | Socket-based ONLINE/OFFLINE, heartbeats, stale sweeper |
| Video provider integration | `src/videos`, `packages/provider-adapters` | Parse → capability check → official metadata (YouTube oEmbed, optional Data API) |
| Broadcast orchestration | `src/broadcasts` | Target resolution (org-scoped), priority conflicts, start/pause/resume/seek/volume/stop, add/remove targets, emergency stop, completion |
| Realtime communication | `src/realtime` | `/device` and `/admin` namespaces, dispatcher with chunked fan-out, Redis adapter |
| Scheduling | `src/scheduler` | DB-polling, atomic claim, refuses to start broadcasts whose window has passed |
| Notifications | `src/notifications` | In-app, pushed live to dashboards |
| Analytics | `src/analytics` | Aggregates computed only from stored data |
| Audit logging | `src/audit` | Append-only audit trail |
| Billing, API management | schema only | Phase 3 |

## 4. Key flows

### Pairing
1. Player `POST /devices/pairing` → gets `code` (8 chars, 40 bits, unambiguous alphabet), `claimSecret`, `pairUrl` (QR). Only hashes are stored. Code TTL 10 min.
2. Admin enters the code (or scans the QR) → `POST /devices/register` binds it to their organization.
3. Player polls `POST /devices/pairing/status` (secret in body, never in URLs), sees the organization name and asks the person at the screen to **Allow** or **Decline**.
4. `POST /devices/pairing/claim` atomically consumes the code, creates the device and returns an opaque credential **once**. The credential's HMAC is stored, never the token.

### Broadcast
1. `POST /broadcasts`: URL validated again server-side; targets resolved **inside the caller's organization only**; unknown IDs rejected.
2. `start`: atomic status transition (safe with multiple API instances), priority conflict resolution, one `broadcast_commands` row, fan-out of a versioned envelope to each device's private room (published across instances in chunks of 1,000 device ids, see §7).
3. Devices validate (target, org, expiry, duplicate) → `ack RECEIVED` → execute → `ack EXECUTED/FAILED` → report real player state.
4. Target states move only on device reports: `PENDING/OFFLINE → DELIVERED → PLAYING/PAUSED/BUFFERING → COMPLETED/FAILED/UNSUPPORTED`, or `STOPPED/REMOVED` by admins.

### Offline and recovery
* Commands are **never queued** for offline devices. On (re)connect the server issues a **fresh** `LOAD` describing the device's current valid assignment (new message id and expiry). Ended or expired broadcasts are never replayed.
* While disconnected, a player keeps playing content it already loaded (the video comes from the provider, not from us).
* When a reconnecting player reports that it is still showing a broadcast that ended, the server sends it `STOP`.
* Player reconnects use randomized exponential backoff (1 s to 30 s, ±50%) to avoid reconnect storms.

## 5. Data model

See [DATABASE.md](DATABASE.md). PostgreSQL, UUID keys, `organization_id` on every tenant row, soft delete where appropriate, hot presence state split into `device_status` so heartbeats never lock the registry row.

## 6. Security

See [SECURITY.md](SECURITY.md). Highlights: server-side RBAC on every route, organization scoping in every query, per-device revocable credentials, CSP on all three apps, provider allowlist, SSRF-safe metadata fetching (fixed hosts, no redirects, user input only as an encoded parameter), audit logs, emergency stop.

## 7. Scaling path to 100,000 screens

What is measured is in [TESTING.md](TESTING.md); the procedure for 100,000 is in [RUNBOOK_100K.md](RUNBOOK_100K.md).

| Concern | Now (built and load-tested to 50,000 simulated screens) | Further options if 100k staging runs show limits |
|---|---|---|
| Socket connections | Socket.IO on N API instances (about 16,700 sockets measured per instance), Redis adapter for admin rooms | Dedicated gateway service, or managed MQTT (AWS IoT Core) |
| Command fan-out | One Redis pub/sub message per 1,000 device ids (`scgp:device-fanout`); each instance emits only to its own sockets | Regional gateways |
| Ack/state/heartbeat ingestion | Per-instance queues flushed every 25 ms (or 2,000 items) with set-based SQL; connect-time auth batched | Redis Streams/Kafka buffer; time-series store for telemetry |
| Presence | `device_status` rows written in batches; disconnects keyed by instance; sweeper for stale heartbeats | Redis TTL presence with periodic snapshots |
| Database | One PostgreSQL; array parameters (`ANY`, `unnest`) so 100k-device statements stay single round trips | PgBouncer/RDS Proxy, read replica for analytics, monthly partitions for `playback_events` |
| Scheduling and jobs | Worker process; `job_leases` make each job single-runner across replicas | Queue (SQS/BullMQ) for heavier jobs (exports, email) |
| Reconnect storms | Client backoff 1 s to 30 s with 50% jitter; re-sync batched into one LOAD per broadcast | Connection admission control per instance |

**100,000 concurrent devices remains a design target until the runbook passes on production-like infrastructure.**
