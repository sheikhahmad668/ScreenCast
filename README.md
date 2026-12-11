# ScreenCast Global Pro

Remote management for authorized screens: pair screens securely, then start, pause and stop online video on one screen or many through the official provider player. Screens stream directly from the provider (YouTube today); the server sends only control instructions and records what each screen actually reports.

**Status:** Phases 1 to 5 of the roadmap are built and tested; Phase 6 (100,000 screens) has its infrastructure code and validation runbook, but **has not been validated**. See [docs/MILESTONES.md](docs/MILESTONES.md) and [docs/TESTING.md](docs/TESTING.md).

**Validated control-plane scale: 50,000 simulated screens** across 3 API instances on a single 4-core machine (all connected, LOAD at every screen in 9.5 s, every playback confirmed in 18 s, full reconnect storm re-synced in 48 s, 0 server errors). A 100,000 attempt on the same machine ran out of memory at about 75,600 connected screens. Do not sell plan tiers above what has passed on your production infrastructure.

## What's included

* **Accounts and teams:** organizations, 6 roles with server-enforced permissions, invitations by link, member role changes and disabling, two-step sign-in (TOTP) with recovery codes, session list and sign-out, organization switching
* **Screens:** secure pairing (QR or code, approval on the screen), groups (nested: country, city, venue, custom), tags, bulk actions (group, tag, activate, deactivate, stop, mute), administrator-entered locations on a world map, fleet monitoring
* **Player** (`/player`, any modern browser): official YouTube player, auto-reconnect and re-sync, playlists that advance and loop, fallback content when a video cannot play, retry with backoff for transient errors, frozen-player watchdog
* **Broadcasts:** 5-step wizard, single video or playlist, target by screens, groups, tags, location or all; priorities, live control center, emergency stop
* **Scheduling:** one-off and recurring (daily or selected weekdays), per-schedule time zone with daylight-saving handling, overnight windows, a 7-day calendar
* **Reporting:** dashboard, analytics with CSV export, audit log, notifications; real data only
* **Integrations and plans:** scoped API keys, plan quotas enforced at pairing, plan requests (no payment provider is connected)
* **Operations:** background worker with job leases, Prometheus metrics, alert rules and a Grafana dashboard, Terraform for AWS, Docker Compose, OpenAPI docs at `/api/docs`

## Layout

```
apps/backend-api        NestJS API + realtime gateways
apps/admin-web          Next.js admin dashboard
apps/player-web         Vite/React screen player (served at /player/)
apps/backend-api/src/worker.ts  background worker entry (schedules, sweeps, retention)
packages/shared-types   Zod schemas, protocol, permissions (shared by all apps)
packages/provider-adapters  URL parsing, provider capability matrix
packages/database       Prisma schema, migrations, seed
tools/launcher          one-click local launcher (embedded PostgreSQL + single-port gateway)
infrastructure/docker   Dockerfiles, nginx
infrastructure/terraform  AWS (VPC, RDS, ElastiCache, ECS Fargate, ALB, CloudFront, WAF, Secrets Manager)
infrastructure/monitoring Prometheus scrape config, alert rules, Grafana dashboard
tests/e2e, tests/load   browser E2E, device simulator
docs/                   architecture, database, protocol, security, testing, deployment
```

## Start it with one double-click

1. Install **Node.js 22 or newer** (LTS from https://nodejs.org). Nothing else is needed: no Docker, no separate database.
2. Double-click **`Start ScreenCast.bat`** (Windows) or **`Start ScreenCast.command`** (macOS; on Linux run `./start-screencast.sh`).
3. The first run needs internet and takes about 5 to 10 minutes (it installs packages and builds the apps). Later starts take under a minute.
4. Your browser opens **http://localhost:8080**. Click "Create account" to register your organization.
5. Open **http://localhost:8080/player/** on the screen you want to control (or the network address printed in the launcher window, for TVs and other computers on the same Wi-Fi), then pair it from "Screens".

Keep the launcher window open while you use the site; press Ctrl+C or close it to stop. Your data is kept in `.screencast-local/` next to the project (a built-in PostgreSQL database, randomly generated secrets and logs). On Windows, allow Node.js through the firewall when asked if other devices should reach it.

The launcher (`tools/launcher/start.mjs`) runs the database, API (scheduler and realtime included), dashboard and player behind one port. It is meant for this computer and small local networks over plain http. For anything public, use the Docker or AWS deployment in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) with HTTPS. **Preview on this computer:** in the dashboard menu, "Preview on this Computer" takes a video link and a number of screens (1 to 4). It creates the screens on this computer, plays the video once in one window, and switches the screens off when it ends. It is limited to 4 because every screen plays the real video; use the simulated load test for large numbers. Useful options: `--port 9090`, `--rebuild` (after changing code), `--no-open`.

## Quick start (developers)

Requirements: Node 22+, pnpm 10, PostgreSQL 16, Redis 7 (Redis is optional for a single API instance).

```bash
pnpm install
cp .env.example apps/backend-api/.env      # set JWT_ACCESS_SECRET and TOKEN_PEPPER
cp .env.example packages/database/.env     # only DATABASE_URL is needed here
pnpm build:packages
pnpm db:migrate && pnpm db:seed            # seeds roles, permissions, plans; no demo data

pnpm dev:api       # http://localhost:4000  (Swagger: /api/docs)
pnpm dev:admin     # http://localhost:3000
pnpm dev:player    # http://localhost:5173/player/
# optional, to run scheduled jobs outside the API (set SCHEDULER_ENABLED=false on the API then):
# cd apps/backend-api && pnpm build && SCHEDULER_ENABLED=true node dist/worker.js
```

1. Register at http://localhost:3000/register.
2. Open the player on a screen (or another browser tab) and note the pairing code.
3. In the admin, go to Screens → Pair a screen, enter the code, then press **Allow** on the screen.
4. Start a broadcast from Broadcasts → New with a YouTube link you are authorized to show.

Or run everything in Docker: `cp .env.example .env`, set the two secrets, `docker compose up --build`, open http://localhost:8080.

## Tests

```bash
pnpm test:unit                       # shared-types, provider-adapters
createdb screencast_test             # once
pnpm test:api                        # needs DATABASE_URL pointing at a *_test database
pnpm --filter @screencast/player-web test
node tests/e2e/full-flow.mjs         # needs the three apps running and Chrome
node tests/e2e/advanced-flow.mjs     # groups, playlists, fallback, schedules, team, MFA, API keys
```

## Provider rules

Playback always uses the provider's official embedded player with its branding, ads and restrictions intact. The platform never downloads videos, extracts stream URLs, bypasses DRM, region or age restrictions, or inflates views. Some videos cannot be embedded, and browsers may block autoplay with sound; the player reports these as errors instead of working around them. Details: [docs/PLAYER.md](docs/PLAYER.md).

Only YouTube is enabled. Other providers (Vimeo, Facebook, authorized HLS/DASH) need their own player adapters and were not part of this work. A YouTube Data API key (`YOUTUBE_API_KEY`) is optional and adds duration, live status and region information; without it validation uses YouTube oEmbed.

## Docs

[Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [Realtime protocol](docs/REALTIME_PROTOCOL.md) · [Player](docs/PLAYER.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Deployment](docs/DEPLOYMENT.md) · [100k runbook](docs/RUNBOOK_100K.md) · [Milestones](docs/MILESTONES.md)

## External services and credentials you need to provide

* **YouTube Data API key** (optional): adds duration, live status and region restrictions to validation.
* **Email provider** (not connected): invitations are shared as copyable links; password reset and email notifications need an SMTP or email API account.
* **Payment provider** (not connected): plans are applied by the platform operator after a request; card billing needs, for example, a Stripe account and keys.
* **AWS account** (for the Terraform): ACM certificates for your domain in your region and in us-east-1, and a remote state bucket.
