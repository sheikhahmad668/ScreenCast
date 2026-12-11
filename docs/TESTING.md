# Testing and validation record

Everything below was actually executed on 11 December 2026 in a Linux build container (4 vCPU, 15 GB RAM, PostgreSQL 16 and Redis on the same host). Nothing here was run on physical screens or in a cloud deployment.

## Automated suites

| Suite | Command | Result |
|---|---|---|
| shared-types unit tests (command validation, schemas) | `pnpm --filter @screencast/shared-types test` | 8 passed |
| provider-adapters unit tests (URL parsing, look-alike hosts, capability matrix) | `pnpm --filter @screencast/provider-adapters test` | 15 passed |
| player controller tests (ack flow, expiry, duplicates, misaddressed, reconnect no-reload, stop, revoke, **playlist advance and loop, retry with backoff then fallback, skip embed-disabled playlist item, frozen-player watchdog**) | `pnpm --filter @screencast/player-web test` | 9 passed |
| API tests: auth, rate limiting, refresh reuse detection, RBAC, organization isolation, pairing, CSV, video validation, realtime lifecycle, **groups/tags/bulk actions, playlists and fallback, recurring schedules (exactly-once), team invitations and last-admin protection, two-step sign-in and recovery codes, API key scopes, plan quotas, analytics report/CSV/fleet, time-zone maths (DST, overnight, weekly), RFC 6238 TOTP vectors** | `pnpm --filter @screencast/backend-api test` | 37 passed in 7 suites |
| Realtime + advanced suites through the Redis adapter (multi-instance mode) | `TEST_REDIS_URL=redis://localhost:6379 … jest test/realtime.spec.ts test/advanced.spec.ts` | 17 passed |
| Browser E2E, Phase 1 flow (headless Chrome): register → pair /player with on-device approval → wizard → screen plays → device-confirmed status → pause → stop → dashboard → light mode → mobile | `node tests/e2e/full-flow.mjs` | passed |
| Browser E2E, Phases 2-4 (headless Chrome, real admin UI + real /player tab): nested groups and tag → bulk add to group → playlist → wizard targets the parent group → screen plays item 1, advances to item 2, loops → embed-disabled video switches to fallback content and the screen page shows it → coordinates entered → map shows the screen → recurring schedule starts its occurrence automatically → monitoring and analytics pages, CSV download → API key works on /devices and is refused on /team → invited Analyst joins with limited navigation → billing page → two-step sign-in enabled, then required at login | `node tests/e2e/advanced-flow.mjs` | passed |
| Terraform (AWS) | `terraform init -backend=false && terraform validate` (providers aws 5.100.0, random 3.7.2) | valid; **not applied** to any AWS account |
| Prometheus config and alert rules | `promtool check config` / `promtool check rules` | valid (6 rules) |

The browser tests use the player's **development-only test adapter** (`?testAdapter=1`, with `testDuration` to make videos end and `testFail` to simulate an embed-disabled video), so they prove the control plane and the UI, not YouTube playback. The container's network blocks YouTube, so **real YouTube playback was not exercised here**.

## One-click launcher

Run on Linux (Node 22) from a clean copy with no `node_modules`, builds or `.env` files: the launcher installed dependencies, started the embedded database, built every app, migrated and seeded, and served the site on port 8080. Both browser suites then passed through the launcher's gateway (`ADMIN_URL=http://localhost:8080 PLAYER_URL=http://localhost:8080/player/`), with the player rebuilt with `VITE_ENABLE_TEST_ADAPTER=true` for that run only (the launcher's normal build keeps the test adapter off). Also checked: a second double-click detects the running copy and just opens the browser; Ctrl+C stops every process and the database; a restart skips install and build and keeps the data. Not yet run on real Windows or macOS hardware.

## Preview on this computer (launcher only)

`tests/e2e/preview-flow.mjs` (against the launcher, player built with the test adapter): type a link and 3 screens, the screens are created and connect automatically in one window, all 3 confirm PLAYING, and when the video ends every screen switches off. Passed. Real YouTube playback is limited to 4 local screens on purpose: many windows on one computer playing a video once would be artificial views. Use the simulated load test for large numbers.

## Control-plane load tests (simulated devices, own infrastructure only)

Simulated devices exchange only control messages (auth, HELLO, heartbeats every 30 s, acks, state reports); no provider traffic. Everything ran on **one 4 vCPU / 16 GB container**: PostgreSQL, Redis, every API instance and the simulator processes shared the same CPUs. That makes these numbers conservative for the server, but it is not a production environment.

### Final code (after batched ingestion, cross-instance fan-out, set-based broadcast SQL)

| Simulated screens | API instances | Connected | Broadcast: LOAD at all screens | All device-confirmed PLAYING | Pause to all | Reconnect storm (every socket dropped) | Stop to all | Server ingest errors | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| 10,000 | 3 (+ Redis) | 10,000 / 10,000 in 7.6 s, 0 failed | 1.95 s (API call 1.9 s) | 4.1 s | 0.6 s | 10,000 back and re-synced in 6.2 s | 1.2 s | 0 | **Pass** |
| 50,000 | 3 (+ Redis) | 50,000 / 50,000 in 30.1 s, 0 failed | 9.5 s (API call 10.6 s) | 18.1 s | 6.2 s | 50,000 back and re-synced in 47.5 s (360 retries) | 5.2 s | 0 | **Pass (single machine)** |
| 100,000 | 6 (+ Redis) | about 75,600 connected (server count) when this container's memory limit stopped one API instance | not reached | | | | | | **Not passed; not validated** |

Measured footprint: about 16,700 sockets per API instance at 0.8 to 1.8 GB resident memory. The 100,000 attempt failed for a resource reason of this machine (memory cgroup limit; also a 20,000 open-file limit per process that could not be raised here), not a functional error, but **a failed run is a failed run**: 100,000 must be validated with the procedure in [RUNBOOK_100K.md](RUNBOOK_100K.md) on production-like infrastructure.

### Earlier runs in this session (for comparison)

| Simulated screens | Setup | Result |
|---|---|---|
| 10,000 | Phase 1 code, 1 instance | **Fail**: 9,619 connected, create call 55 s, confirmations 56 s |
| 1,000 | batched ingestion, 1 instance | Pass: connected in 1.3 s, LOAD 288 ms, confirmed 1.2 s, storm re-sync 1.9 s |
| 10,000 | batched ingestion, 1 instance | Pass: connected in 10.5 s, LOAD 2.5 s, confirmed 6.1 s, storm 11.9 s |
| 10,000 | batched ingestion, 3 instances | Pass: LOAD 2.8 s, confirmed 4.5 s, storm 10.6 s |
| 50,000 | before fan-out and SQL optimizations, 3 instances | 50,000 connected; LOAD 16.8 s; confirmed 25.1 s; storm: 49,469 of 50,000 back (no client retry at the time) |

**Current validated capacity: 50,000 concurrent simulated screens across 3 API instances on a single machine.** Production capacity must be re-measured on the target infrastructure.

Reproduce (staging only):

```bash
DATABASE_URL=… TOKEN_PEPPER=… node tests/load/seed-load-devices.mjs 10000 /tmp/load10k.json
node tests/load/device-simulator.mjs --devices /tmp/load10k.json \
  --api http://localhost:4000,http://localhost:4001,http://localhost:4002 --workers 4 --ramp 2000 --storm --out result.json
```

Each simulator worker process stays under about 18,000 sockets (file-descriptor and ephemeral-port limits). Load tests must target only your own staging infrastructure. Use a dedicated staging database; the seed creates a clearly labelled `[LOAD TEST]` organization, and the credentials file it writes must be deleted afterwards.

## Not yet validated (must be done before production)

* The one-click launcher on a real Windows or macOS machine (tested on Linux only).
* Real YouTube playback on physical devices (Windows/Chrome, Raspberry Pi/Chromium, Android TV, ChromeOS, a smart TV browser), including autoplay policy and kiosk setup.
* A screen on a different network from the server (works by design over HTTPS/WSS, not tested here).
* Docker images: the Dockerfiles and compose file were written but the image build could not complete in the build container (its TLS-intercepting proxy is not trusted inside Docker builds). Build them on your machine or in CI.
* CI workflow (written, not yet run on GitHub).
* 100,000 screens, multi-host and multi-region runs, failover and restore drills ([RUNBOOK_100K.md](RUNBOOK_100K.md)).
* Terraform apply to a real AWS account, and the Grafana dashboard against a live Prometheus.
* Email delivery (invitations are shared as links; no email provider is connected) and card payments (no payment provider is connected).
