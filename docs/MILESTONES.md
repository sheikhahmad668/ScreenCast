# Development milestones

Mapped to the six-phase roadmap. Status legend: ✅ built and tested · 🟡 built, not fully validated · ⬜ not started.
Every "tested" claim points to a run recorded in [TESTING.md](TESTING.md).

| Phase | Target | Focus | Status |
|---|---|---|---|
| 1 | 10 screens | Functional MVP | ✅ |
| 2 | 100 screens | Reliable remote playback | ✅ |
| 3 | 1,000 screens | Advanced management | ✅ |
| 4 | 10,000 screens | Enterprise infrastructure | ✅ (10,000 simulated on 1 and on 3 instances) |
| 5 | 50,000 screens | Distributed architecture | ✅ on a single machine with 3 instances; must be repeated on production infrastructure |
| 6 | 100,000 screens | Large-scale production validation | 🟡 infrastructure and runbook written; **not validated** (single-machine attempt stopped at about 75,600) |

## Phase 1: Functional MVP

| Item | Status | Evidence |
|---|---|---|
| Monorepo, shared types, provider adapter package | ✅ | `packages/*`, unit tests |
| Multi-tenant database schema, migrations, seed (roles, permissions, plans; no demo data) | ✅ | `packages/database/prisma` |
| Authentication (register, login, refresh rotation with reuse detection, logout, lockout) | ✅ | `test/auth.spec.ts` |
| Server-side RBAC (6 roles) and organization isolation | ✅ | `test/authorization.spec.ts` |
| Device pairing (code + QR + on-device approval, single use, expiry) | ✅ | `test/pairing.spec.ts`, browser E2E |
| `/player` with the YouTube IFrame adapter, kiosk-friendly, offline resilient | ✅ | player tests, browser E2E (test adapter) |
| Realtime control plane (versioned, expiring, acknowledged commands; reconnect sync) | ✅ | `test/realtime.spec.ts` (also via Redis) |
| Broadcast wizard, live control center, individual control, emergency stop | ✅ | browser E2E |
| Dashboard, screens list, CSV export, audit log, notifications, light/dark, responsive | ✅ | browser E2E, screenshots |

## Phase 2: Reliable remote playback

| Item | Status | Evidence |
|---|---|---|
| Playlists (validated per item, ordered, loop) delivered in LOAD; player advances on ENDED | ✅ | `advanced.spec.ts`, player tests, advanced browser E2E |
| Fallback content when the main video cannot play (e.g. embedding disabled) | ✅ | player tests, advanced browser E2E |
| Retry with exponential backoff for transient player errors; errors being recovered are not counted as failed deliveries | ✅ | player tests, `advanced.spec.ts` |
| Frozen-player watchdog (position not advancing while PLAYING → reload at the same position) | ✅ | player tests |
| Playlist position and fallback state reported and shown per screen | ✅ | `advanced.spec.ts`, advanced browser E2E |
| Recurring schedules (daily / weekdays), per-schedule time zone, DST-safe, overnight windows, exactly-once occurrence start, automatic end | ✅ | `occurrence.spec.ts`, `advanced.spec.ts`, advanced browser E2E |
| 7-day schedule calendar | ✅ | advanced browser E2E (screenshot) |

## Phase 3: Advanced management

| Item | Status | Evidence |
|---|---|---|
| Nested screen groups (country, city, venue, custom) with cycle protection; tags | ✅ | `advanced.spec.ts`, advanced browser E2E |
| Bulk actions (group, tag, activate, deactivate, stop, mute/unmute), org-scoped, permission-checked per action | ✅ | `advanced.spec.ts`, advanced browser E2E |
| Broadcast and schedule targeting by groups (including sub-groups) and tags | ✅ | `advanced.spec.ts`, advanced browser E2E |
| Team: invitations by link, role changes, disable (signs out everywhere), remove, last-administrator protection | ✅ | `advanced.spec.ts`, advanced browser E2E |
| Global screen map from administrator-entered coordinates (aggregates above 3,000 points) | ✅ | advanced browser E2E |
| Device monitoring (connection quality, heartbeat age, player versions, errors, long-offline) | ✅ | advanced browser E2E |
| Analytics report with CSV export | ✅ | `advanced.spec.ts`, advanced browser E2E |
| Organization settings (name, time zone, default mute, command lifetime) and organization switching | ✅ | typechecked; settings page exercised in E2E |

## Phase 4: Enterprise infrastructure

| Item | Status | Evidence |
|---|---|---|
| Batched device ingestion (connects, acks, states, heartbeats, disconnects) with set-based SQL | ✅ | 10k and 50k load runs, 0 ingest errors |
| Batched device authentication at connect | ✅ | load runs |
| Background worker process with job leases (scheduler, presence sweep, retention) | ✅ | `worker.ts`, lease tests via scheduler |
| Two-step sign-in (TOTP, encrypted secrets, single-use recovery codes), session management | ✅ | `advanced.spec.ts`, advanced browser E2E |
| Scoped API keys, deny-by-default on non-integration routes | ✅ | `advanced.spec.ts`, advanced browser E2E |
| Plans and quotas enforced at pairing; plan requests; platform operator view | ✅ (no payment provider) | `advanced.spec.ts` |
| Prometheus `/metrics` (token-protected), data retention job | ✅ | manual scrape during load test |
| Single SSO (SAML/OIDC), email delivery, card payments | ⬜ | need external accounts; not part of this work |
| Additional providers (Vimeo, Facebook, HLS/DASH) | ⬜ | need adapters; YouTube only |

## Phase 5: Distributed architecture

| Item | Status | Evidence |
|---|---|---|
| Multiple API instances behind one Redis: cross-instance device fan-out via pub/sub (chunks of 1,000), local emits per instance | ✅ | 10k and 50k runs on 3 instances |
| Singleton jobs safe with many replicas (leases) | ✅ | scheduler only on one replica during multi-instance runs |
| Reconnect storm handling (client backoff with jitter, batched re-sync per broadcast) | ✅ | 50,000 of 50,000 re-synced in 47.5 s |
| Load test on separate hosts / production network | ⬜ | see RUNBOOK_100K.md |

## Phase 6: Large-scale production validation

| Item | Status | Evidence |
|---|---|---|
| Terraform for AWS: VPC (3 AZ), RDS PostgreSQL Multi-AZ, ElastiCache Redis with failover, ECS Fargate (API, worker, admin, migrate), ALB with stickiness, CloudFront + WAF, S3 player, Secrets Manager, KMS, CloudWatch alarms, autoscaling | 🟡 | `terraform validate` passes; **never applied** |
| Prometheus alert rules and Grafana dashboard | 🟡 | `promtool` passes; not run against a live Prometheus |
| 100,000-screen validation procedure and pass criteria | 🟡 | [RUNBOOK_100K.md](RUNBOOK_100K.md) |
| 100,000 simulated screens | ⬜ **not validated** | single-machine attempt stopped at about 75,600 (machine memory limit) |
| Failover drills (task, database, Redis), 2-hour soak | ⬜ | in the runbook |

**Do not market support for more than the largest load level that has passed on the infrastructure you run.**
