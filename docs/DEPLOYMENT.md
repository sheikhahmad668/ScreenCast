# Deployment

> Status: the platform has run locally and in automated tests only. Nothing has been deployed to a cloud environment yet, the Terraform has been validated but not applied, and the Docker images have not been built in the build container (see TESTING.md). Treat this as the deployment plan.

## Environments

| Environment | Purpose | Data |
|---|---|---|
| development | local machine, `pnpm dev:*` | your own local DB |
| test | automated tests | `*_test` database, recreated per run (the test setup refuses any other DB name) |
| staging | production-like, load tests | separate DB, separate secrets, `[LOAD TEST]` orgs only |
| production | customers | managed, encrypted, backed up |

## Local, one click (no Docker)

`Start ScreenCast.bat` / `Start ScreenCast.command` / `start-screencast.sh` run `tools/launcher/start.mjs`, which needs only Node.js 22+. It installs dependencies, starts an embedded PostgreSQL 16 (`embedded-postgres` package, data in `.screencast-local/pgdata`), generates local secrets once (`.screencast-local/secrets.json`), builds the apps, applies migrations and reference data, then serves everything at http://localhost:8080 through a small Node gateway (`/api` and `/realtime` to the API, `/player/` static, the rest to the dashboard). It runs a single API instance without Redis and sets `COOKIE_SECURE=false` because it serves plain http; do not expose it to the internet. Tested on Linux from a clean copy (install, build, both browser end-to-end suites through port 8080, restart with data kept, Ctrl+C shutdown). Not yet run on a real Windows or macOS machine.

## Local with Docker Compose

```bash
cp .env.example .env          # set JWT_ACCESS_SECRET and TOKEN_PEPPER (openssl rand -base64 48)
docker compose up --build
# open http://localhost:8080  (admin)   http://localhost:8080/player/  (screens)
```

`migrate` runs `prisma migrate deploy` and the seed (permissions, roles, plans, provider status; no demo data) before the API starts. Nginx (`infrastructure/docker/nginx.conf`) routes `/api` and `/realtime` to the API, `/player/` to the player and everything else to admin-web.

## Production layout (AWS, `infrastructure/terraform`)

The Terraform in `infrastructure/terraform` implements this layout. It passes `terraform validate` but has **not been applied** to an AWS account yet; review it, set `terraform.tfvars` (see `terraform.tfvars.example`), configure a remote state backend, then `terraform plan` in a staging account first.


```
Route 53 → CloudFront + WAF ─┬─ /player/*  → S3 (static player build)
                             ├─ /*        → admin-web (ECS Fargate, 2+ tasks)
                             └─ ALB ─ /api/*, /realtime/* → backend-api (ECS Fargate, 2+ tasks, ALB stickiness on)
backend-api → RDS PostgreSQL (Multi-AZ, encrypted, PITR) via RDS Proxy/PgBouncer
backend-api → ElastiCache Redis (Socket.IO adapter; later presence and queues)
Secrets Manager → JWT_ACCESS_SECRET, TOKEN_PEPPER, DATABASE_URL, YOUTUBE_API_KEY
CloudWatch / OpenTelemetry → logs, metrics, alarms
```

* ALB idle timeout ≥ 120 s for WebSockets. Clients prefer WebSocket but can fall back to HTTP long-polling, which needs ALB sticky sessions (or remove the polling fallback).
* Run `prisma migrate deploy` as a one-off task before rolling out a new API version. Migrations must be backwards compatible with the previous API version (expand/contract).
* Scheduled jobs run in the **worker** (`node dist/worker.js`, `SCHEDULER_ENABLED=true`); API tasks run with `SCHEDULER_ENABLED=false`. Job leases in the `job_leases` table make each job run on one replica, so a second worker task is a safe hot standby.
* Each instance needs a unique `INSTANCE_ID` (the ECS task id is fine).
* Set `NODE_ENV=production`, `TRUST_PROXY` to the number of proxies, `CORS_ORIGINS` and `ADMIN_PUBLIC_URL` to the real HTTPS origins, and build the player with `VITE_API_URL=https://…` and `VITE_ENABLE_TEST_ADAPTER=false`.

## TLS

Terminate TLS at CloudFront/ALB with ACM certificates; redirect HTTP to HTTPS; HSTS is sent by admin-web. Screens connect with `wss://`.

## Releases and rollback

1. CI (`.github/workflows/ci.yml`) runs typecheck, unit, API (with Postgres and Redis), builds and a `pnpm audit` report (currently non-blocking; make it blocking once the baseline is clean).
2. Build images tagged with the git SHA; push to ECR.
3. Deploy to staging, run E2E and a control-plane load test at the target scale.
4. Deploy production with ECS rolling or blue/green; screens reconnect automatically and re-sync their assigned content.
5. Rollback: redeploy the previous image tag. Because migrations are expand/contract, the previous API version still works on the new schema.

## Backups and recovery

RDS automated backups with point-in-time recovery (35 days), daily snapshots copied to a second region, and a restore drill each quarter. Redis holds no data that cannot be rebuilt (screens reconnect and re-sync).

## Monitoring

Set `METRICS_TOKEN` to enable `GET /api/v1/metrics` (Prometheus format, bearer token). `infrastructure/monitoring` has a scrape config, alert rules (instance down, ingest errors, slow flushes, sudden drop in connected screens, socket imbalance, memory) and a Grafana dashboard. CloudWatch alarms for the ALB, RDS, Redis and ECS are created by the Terraform.

## Scaling path

Validated: 50,000 simulated screens across 3 API instances on a single 4-core machine (see TESTING.md). 100,000 is **not validated**; follow [RUNBOOK_100K.md](RUNBOOK_100K.md) on staging infrastructure before selling that tier.
