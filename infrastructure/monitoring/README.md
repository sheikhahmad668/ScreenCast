# Monitoring

| File | What it is | Checked with |
|---|---|---|
| `prometheus.yml` | Scrapes `/api/v1/metrics` on every API instance (bearer token from `METRICS_TOKEN`) | `promtool check config`: valid |
| `alerts.yml` | 6 alert rules: instance down, ingest write errors, slow flushes, connected screens dropping over 20% in 10 min, socket imbalance between instances, high memory | `promtool check rules`: valid |
| `grafana-dashboard.json` | Connected screens (total and per instance), device messages per second by kind, flush duration, memory | JSON valid; import into Grafana and pick your Prometheus data source |

Exported metrics: `scgp_device_sockets`, `scgp_ingest_messages_total{kind}`, `scgp_ingest_flushes_total`, `scgp_ingest_errors_total`, `scgp_ingest_flush_ms{which="last|max"}`, `process_resident_memory_bytes`, `nodejs_heap_used_bytes`, `process_uptime_seconds`, each labelled with `instance`.

`/api/v1/metrics` returns 404 unless `METRICS_TOKEN` is set. These files have not been run against a live Prometheus/Grafana yet. AWS-level alarms (ALB, RDS, Redis, ECS) are in the Terraform.
