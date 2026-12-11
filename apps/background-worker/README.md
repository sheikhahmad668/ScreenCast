# background-worker

The worker is built from the API package so it shares the same domain code and database client:
**`apps/backend-api/src/worker.ts`**, run with `node dist/worker.js` after `pnpm --filter @screencast/backend-api build`.

It runs, each guarded by a lease in the `job_leases` table so only one replica executes it at a time:

* the scheduler: starts and ends one-off broadcasts, starts each recurring-schedule occurrence exactly once, cancels expired windows
* the presence sweeper: marks screens offline when heartbeats stop
* data retention: deletes playback events, health reports and old commands after `TELEMETRY_RETENTION_DAYS`, expires pairing codes

Requirements: `REDIS_URL` (admin dashboards receive live updates through the Socket.IO Redis emitter) and `SCHEDULER_ENABLED=true`. Run API instances with `SCHEDULER_ENABLED=false` when a worker is deployed. Docker Compose (`worker` service) and the Terraform (`worker` ECS service, 2 tasks) already do this.

This folder is kept only as a pointer.
