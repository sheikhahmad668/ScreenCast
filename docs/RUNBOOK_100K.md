# Runbook: validating 100,000 screens (Phase 6)

**Status: not validated.** 100,000 concurrent screens has not been demonstrated on production-grade infrastructure. The largest *passed* simulation is in [TESTING.md](TESTING.md). Do not advertise 100,000-screen support until every pass criterion below has been met in a staging environment that matches production, and the results are recorded in TESTING.md.

## 1. What "validated" means

A run passes only if **all** of these hold, measured from the simulator and from server metrics:

| # | Criterion | Target |
|---|---|---|
| 1 | Screens connected and authenticated | 100,000 of 100,000 within 5 minutes at a ramp of at most 1,000/s, under 0.1% failed attempts after retries |
| 2 | Broadcast to all 100,000 screens: LOAD received | 99.9% within 15 s of the API call, 100% within 60 s |
| 3 | Device-confirmed playback (`PLAYING` acknowledged) | 99.9% within 30 s |
| 4 | Pause, then stop, to all screens | 99.9% received within 10 s each |
| 5 | Reconnect storm (every socket dropped at once) | 99.9% back online **and** re-synced to their current broadcast within 3 minutes |
| 6 | Steady state, 2 hours, heartbeats every 30 s | 0 ingest errors (`scgp_ingest_errors_total`), flush time p99 under 2 s, no API task restarts, memory flat |
| 7 | Single API task failure (stop one task) | its screens reconnect to other tasks and re-sync within 2 minutes; no loss elsewhere |
| 8 | Database failover (RDS Multi-AZ reboot with failover) | service recovers without manual action within 5 minutes; no duplicated or lost commands |
| 9 | Redis failover (ElastiCache primary failover) | fan-out recovers within 2 minutes |
| 10 | Admin dashboard and API while at 100k | p95 under 1 s for screens list, broadcast status and dashboard endpoints |
| 11 | Security checks at scale | revoked and deactivated screens are refused; cross-organization commands refused (re-run `test/authorization.spec.ts` against staging) |

## 2. Environment

* Provision with `infrastructure/terraform` in a **separate staging account or VPC**, same instance classes as production.
* Starting sizes (derived from measurements, to be confirmed by this runbook):
  * API: 8 to 10 Fargate tasks, 2 vCPU / 4 GB each, target about 12,000 sockets per task. Measured on a shared 4-core machine: about 16,700 sockets per instance at about 0.9 to 1.8 GB resident memory.
  * PostgreSQL: db.r6g.2xlarge Multi-AZ, gp3 storage; `max_connections` 1000; `DATABASE_POOL_SIZE` 20 per task.
  * Redis: cache.r6g.large primary + replica.
  * Worker: 2 tasks (one active via job leases).
* **Load generators:** separate EC2 instances in the same region (for example 5 × c7i.2xlarge), **never** in the application's VPC subnets. Each generator process holds at most about 18,000 sockets (file-descriptor and ephemeral-port limits), so run 6 to 8 processes across the instances. Raise `ulimit -n` to 200000 and widen `net.ipv4.ip_local_port_range` on the generators.
* Point generators at the public hostname (through CloudFront and the ALB) for at least one full run, so the edge path is tested, not only direct task addresses.

## 3. Procedure

1. Deploy the exact release under test. Record the git SHA and task definition revisions.
2. Seed 100,000 load-test devices into a dedicated `[LOAD TEST]` organization in **staging only**:
   `DATABASE_URL=… TOKEN_PEPPER=… node tests/load/seed-load-devices.mjs 100000 /secure/load100k.json`
   The output file holds device credentials: keep it on the generators only and delete it afterwards.
3. Split the credentials file across generators (for example `jq` slices of 20,000).
4. On each generator run:
   `node tests/load/device-simulator.mjs --devices slice.json --api https://<app_domain> --workers 2 --ramp 200 --storm --out result-<host>.json`
   Start generators together; the combined ramp is the sum of `--ramp` values.
5. Watch the Grafana dashboard (`infrastructure/monitoring/grafana-dashboard.json`) and CloudWatch alarms during the run.
6. For criteria 6 to 9, keep the fleet connected and perform the failure injections one at a time, with 10 minutes between them.
7. Collect: simulator JSON outputs, `/api/v1/metrics` snapshots from every task, RDS Performance Insights top SQL, ElastiCache CPU, ALB 5xx and target response times.

## 4. Recording results

Add a row to the results table in [TESTING.md](TESTING.md) with the date, release SHA, environment sizes, and each criterion's measured value. If any criterion fails, record the failure, fix, and repeat the whole run. Only when a full run passes may the product state "validated for 100,000 screens", and only for the documented environment size.

## 5. Known risks to watch

* **Socket distribution after scale-out.** Existing sockets stay on old tasks; new tasks only receive new connections. A rolling restart rebalances (screens reconnect automatically, with jitter).
* **Reconnect storms after a regional network event.** The player uses exponential backoff with 50% jitter (1 s up to 30 s). The 50k single-machine run needed about 360 retries for 50,000 screens.
* **PostgreSQL write load.** Device telemetry is batched (`INGEST_FLUSH_MS`, 25 ms) and written with set-based SQL. If flush times grow, first increase the batch interval, then consider partitioning `playback_events` by month and moving telemetry to a time-series store.
* **Provider limits.** The control plane does not touch video traffic, but every screen loads the provider's player directly. Very large simultaneous starts of one video are subject to the provider's own delivery; ScreenCast cannot change that.
