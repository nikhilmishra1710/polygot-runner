# Operations Guide

This document covers deploying, monitoring, and troubleshooting the polyglot execution platform.

---

## Deployment

### docker-compose (Development / Single-Host)

```bash
# 1. Configure secrets (first time only)
cp .env.example .env
# Edit .env with strong passwords

# 2. Start stack
docker-compose up -d
```

Brings up 4 services:

| Service | Image | Ports | Notes |
|---------|-------|-------|-------|
| `postgres` | `postgres:15-alpine` | `5432` | Persistent volume `pgdata`, healthcheck |
| `worker` | `deployment/docker/Dockerfile.worker` | `50051` | **Privileged**, host cgroup mount, `RUST_LOG` |
| `api` | `deployment/docker/Dockerfile.api` | `8080` | Depends on postgres (healthy) + worker |
| `web` | `web/Dockerfile` | `5173` | Vite dev server, `VITE_API_URL` |

**Worker requirements (critical):**
```yaml
worker:
  privileged: true                    # namespaces, cgroups, pivot_root
  cgroup: host                        # or --cgroupns=host
  volumes:
    - /sys/fs/cgroup:/sys/fs/cgroup:rw  # cgroup v2 writes
```

Without `privileged: true` and the host cgroup mount, the sandbox **cannot** create namespaces or write cgroup limits.

### Environment Variables (via `.env`)

All configuration is driven by `.env` (gitignored). See `docs/configuration.md` for full table.

Key variables:

| Component | Variable | Default | Notes |
|-----------|----------|---------|-------|
| **Postgres** | `POSTGRES_PASSWORD` | *(required)* | **No default** — must set in `.env` |
| **Postgres** | `POSTGRES_USER` | `ide_user` | |
| **Postgres** | `POSTGRES_DB` | `ide_runtime` | |
| **API** | `DATABASE_URL` | *(derived)* | Auto-composed from postgres vars in `.env.example` |
| **API** | `WORKER_ADDR` | `worker:50051` | Internal docker DNS name |
| **API** | `CORS_ORIGIN` | `http://localhost:5173` | Change for prod domain |
| **API** | `COOKIE_SECURE` | `false` | **Must be `true` behind HTTPS** |
| **API** | `COOKIE_MAX_AGE` | `86400` | Session TTL seconds |
| **Worker** | `RUST_LOG` | `info` | `debug` for verbose |
| **Web** | `VITE_API_URL` | `http://localhost:8080/v1` | Build-time baked into JS |

---

## Health Checks

Postgres has a healthcheck (`pg_isready`). API depends on `postgres:service_healthy`.

**API/Worker `/healthz` not yet implemented.** TODO.

---

## Log Aggregation

The API and worker emit structured logs to stdout/stderr:

| Component | Format | Key Fields |
|-----------|--------|------------|
| API (`handler.go`, `manager.go`, `*_store.go`) | `log.Printf` with `key=value` | `job_id`, `user`, `state`, `err` |
| Worker (`grpc_server.rs`, `execution_engine.rs`, `process_runner.rs`) | `tracing` (structured) | `job_id`, `language`, `termination`, `wall_time_ms`, `max_rss_bytes` |

**Recommended pipeline:**
- **Loki** + **Promtail** (Docker logging driver `loki`)
- **Fluent Bit** → Elasticsearch / OpenSearch
- **Vector** → any backend

**Example log lines:**
```
execution:create:started job_id=abc user=alice language=python files=1
grpc:execute-request job_id=abc language=Python files=1
execution:finished job_id=abc
manager:cleanup job_id=abc
```

---

## Scaling Notes

| Component | Scaling Model | Current Limitation |
|-----------|---------------|-------------------|
| **API** | Stateless, horizontal | None — add replicas behind LB |
| **Worker** | Single gRPC call = 1 blocking task | **No concurrency limit** — each `Execute` spawns `tokio::task::spawn_blocking` unbounded |
| **Postgres** | Connection pool (`pgxpool`) | Max connections not tuned |

**To add worker concurrency limit:** introduce a semaphore in `GrpcWorkerServer::execute` (e.g., `tokio::sync::Semaphore`).

---

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `cgroup: EACCES` / `mkdir /sys/fs/cgroup/... failed` | Worker not privileged or cgroup mount missing | Ensure `privileged: true` + `-v /sys/fs/cgroup:/sys/fs/cgroup:rw` |
| `seccomp: EPERM` / `install seccomp filter failed` | Kernel too old / missing seccomp support | Requires Linux 3.17+; check `CONFIG_SECCOMP=y` |
| `pivot_root: Permission denied` | WSL2 restriction on unprivileged mount | Run on native Linux or WSL2 with `kernel.commandline = "user_namespace=1"` |
| `mount proc failed` | WSL2 / container without `CAP_SYS_ADMIN` | Same as above; worker needs `privileged` |
| `Postgres migration failed` | DB not ready / wrong DSN | Check `DATABASE_URL`; `depends_on` doesn't wait for readiness |
| `WebSocket connection failed` | CORS / cookie not sent | API CORS hardcoded to `http://localhost:5173`; web must use credentials |

---

## Backup & Restore

**Postgres data** lives in the `pgdata` Docker volume:

```bash
# Backup
docker run --rm -v ide-runtime_pgdata:/data -v $(pwd):/backup alpine tar czf /backup/pg_backup.tar.gz -C /data .

# Restore
docker run --rm -v ide-runtime_pgdata:/data -v $(pwd):/backup alpine tar xzf /backup/pg_backup.tar.gz -C /data
```

---

## Production Hardening Checklist

- [ ] Enable TLS (terminate at LB or API) → set cookie `Secure: true`
- [ ] Make CORS origin configurable (currently hardcoded)
- [ ] Add `/healthz` + `/readyz` endpoints
- [ ] Limit worker concurrency (semaphore)
- [ ] Tune Postgres pool size (`pgxpool` config)
- [ ] Set resource limits per-request (plumb `limits` through proto)
- [ ] Add Prometheus metrics (`/metrics`)
- [ ] Centralized log aggregation
- [ ] Secrets management (DB password, not in compose file)
