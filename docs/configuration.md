# Configuration Reference

Complete list of configurable knobs across all components.

---

## Environment Variables

### API Gateway (`api/cmd/server/main.go`)

| Variable | Default | Required | Description |
|----------|---------|----------|-------------|
| `WORKER_ADDR` | `127.0.0.1:50051` | No | gRPC address of Rust worker (`workerd`). Compose sets `worker:50051` |
| `API_ADDR` | `0.0.0.0:8080` | No | HTTP listen address for REST + WebSocket |
| `DATABASE_URL` | *(unset)* | No | Postgres DSN (e.g., `postgres://user:pass@host:5432/db?sslmode=disable`). Unset → in-memory store |
| `REDIS_ADDR` | *(unset)* | No | Redis address for the execution queue (e.g., `redis:6379`). Unset → in-memory queue |
| `REDIS_PASSWORD` | *(empty)* | No | Redis password |
| `REDIS_DB` | `0` | No | Redis logical database |
| `REDIS_QUEUE_PREFIX` | `execution` | No | Prefix for queue keys (use per-environment prefixes when sharing Redis) |
| `QUEUE_WORKERS` | `1` | No | Scheduler workers claiming jobs. Must not exceed `WORKER_MAX_CONCURRENT` |
| `QUEUE_LEASE` | `30s` | No | Job lease duration; renewed at one third of the interval |
| `QUEUE_MAX_ATTEMPTS` | `3` | No | Max attempts when a worker fails before emitting `STARTED` |
| `QUEUE_RETRY_BACKOFF` | `2s` | No | Delay before retrying an unstarted job |
| `QUEUE_REAPER_INTERVAL` | `10s` | No | How often expired leases are reclaimed |
| `QUEUE_SWEEP_INTERVAL` | `30s` | No | How often DB queued/running rows are reconciled with Redis |
| `CORS_ORIGIN` | `http://localhost:5173` | No | Allowed CORS origin and WebSocket `Origin` for the web app |
| `COOKIE_SECURE` | `false` | No | Set `true` behind HTTPS (required for production) |
| `COOKIE_MAX_AGE` | `86400` | No | Session cookie TTL in seconds (default 24h) |
| `DB_MAX_CONNS` | `10` | No | Maximum Postgres pool connections |
| `DB_MIN_CONNS` | `0` | No | Minimum idle Postgres pool connections |
| `DB_MAX_CONN_LIFETIME` | `1h` | No | Max age of a pooled connection (Go duration) |
| `DB_MAX_CONN_IDLE_TIME` | `30m` | No | Max idle time before a connection is closed |
| `DB_HEALTH_CHECK_PERIOD` | `1m` | No | Pool background health-check interval |
| `SHUTDOWN_TIMEOUT` | `10s` | No | Grace period to drain HTTP requests on shutdown |
| `LIMITS_MAX_WALL_TIME_MS` | `60000` | No | Ceiling for per-request wall-time limit |
| `LIMITS_MAX_CPU_MS` | `60000` | No | Ceiling for per-request CPU-time limit |
| `LIMITS_MAX_MEMORY_BYTES` | `536870912` (512 MiB) | No | Ceiling for per-request memory limit |
| `LIMITS_MAX_PIDS` | `512` | No | Ceiling for per-request process limit |
| `LIMITS_MAX_FILE_SIZE_BYTES` | `104857600` (100 MiB) | No | Ceiling for per-request file-size limit |
| `LIMITS_MAX_OPEN_FILES` | `1024` | No | Ceiling for per-request open-file limit |

Duration values use Go duration strings (e.g. `30s`, `5m`, `1h`). Limit ceilings must
be at least the corresponding minimum enforced by validation (see
[Per-Request Resource Limits](#per-request-resource-limits)).

### Web IDE (`web/` — build-time via `VITE_*`)

| Variable | Default | Description |
|----------|---------|-------------|
| `VITE_API_URL` | `http://localhost:8080/v1` | Base URL for REST + WebSocket (embedded at build time) |

### Worker (`runtime/src/bin/workerd.rs`)

| Variable | Default | Description |
|----------|---------|-------------|
| `WORKER_MAX_CONCURRENT` | number of CPUs | Max concurrent sandbox executions (semaphore) |

Notes:
- The worker listens on `0.0.0.0:50051` (fixed; not yet configurable).
- Logging is plain-text `INFO` to **stderr**; `RUST_LOG`/`EnvFilter` is **not** wired up yet.
- The worker serves the standard `grpc.health.v1` health service for
  `execution.v1.ExecutionService` and drains on `SIGINT`/`SIGTERM`.

### Redis (`docker-compose.yml`)

Redis runs with append-only persistence (`appendfsync everysec`) and
`maxmemory-policy noeviction`. It is internal-network only and is not published
to the host. Queue keys use `REDIS_QUEUE_PREFIX` (default `execution`).

The API uses Redis when `REDIS_ADDR` is set. If Redis is unavailable, the API
fails fast at startup rather than silently falling back to the in-memory queue.
Redis + in-memory storage is supported for local development but is not a
production configuration.

### PostgreSQL (`docker-compose.yml`)

| Variable | Default | Description |
|----------|---------|-------------|
| `POSTGRES_USER` | `ide_user` | Database user |
| `POSTGRES_PASSWORD` | *(required)* | Database password — **no default** |
| `POSTGRES_DB` | `ide_runtime` | Database name |

### Port Mappings

| Variable | Default | Service |
|----------|---------|---------|
| `API_PORT` | `8080` | API HTTP (host → container 8080) |
| `WEB_PORT` | `5173` | Web dev server (host → container 5173) |

Postgres and Redis are only reachable on the internal `backend` network. The
worker is only reachable on the internal `worker` network, whose only other peer
is the API. None are published to the host by Compose.

---

## Using `.env` (Recommended)

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Edit `.env` with your values (generate a strong `POSTGRES_PASSWORD`)
3. Run:
   ```bash
   docker-compose up -d
   ```

**`.env` is gitignored** — never commit secrets.

---

## Health & Readiness

| Endpoint | Purpose | Behavior |
|----------|---------|----------|
| `GET /healthz` | Liveness | Always `200` while the process serves HTTP |
| `GET /readyz` | Readiness | `200` when the worker answers gRPC health, the Postgres pool (if configured) pings, and Redis (if configured) pings; otherwise `503` with JSON errors |

The Compose `api` service exposes a healthcheck against `/healthz`, and `web`
waits for the API to become healthy before starting.

---

## Graceful Shutdown

- **API:** on `SIGINT`/`SIGTERM`, stops accepting requests, drains within
  `SHUTDOWN_TIMEOUT`, stops scheduler workers, cancels in-flight executions,
  then closes the queue, gRPC connection, and Postgres pool.
- **Worker:** uses `serve_with_shutdown`; on `SIGINT`/`SIGTERM` it stops accepting
  new RPCs and drains in-flight executions.

---

## Per-Request Resource Limits

Implemented end-to-end (proto → API validation → worker enforcement → web UI).

`ExecuteRequest.limits` is an optional `ResourceLimits` message. Every field is
`optional`, so an unset field falls back to the worker default.

| Field | Unit | Worker default | API min | API max (env) | Worker hard clamp |
|-------|------|----------------|---------|---------------|-------------------|
| `wall_time_ms` | ms | `5000` | `100` | `LIMITS_MAX_WALL_TIME_MS` (`60000`) | `100`–`300000` |
| `cpu_limit_ms` | ms | `5000` | `100` | `LIMITS_MAX_CPU_MS` (`60000`) | `100`–`300000` |
| `memory_limit_bytes` | bytes | `100663296` (96 MiB) | `16 MiB` | `LIMITS_MAX_MEMORY_BYTES` (512 MiB) | 16 MiB–2 GiB |
| `pids_limit` | count | `32` | `1` | `LIMITS_MAX_PIDS` (`512`) | `1`–`1024` |
| `file_size_limit_bytes` | bytes | `10 MiB` | `>0` | `LIMITS_MAX_FILE_SIZE_BYTES` (100 MiB) | 1 KiB–256 MiB |
| `max_open_files` | count | `64` | `16` | `LIMITS_MAX_OPEN_FILES` (`1024`) | `16`–`4096` |

Behavior:
- The API rejects out-of-range values with `400 Bad Request`.
- The worker **clamps** every value after mapping, so direct gRPC callers cannot
  request unbounded resources.
- In the web IDE, open **Limits** in the header to set per-run values. Defaults
  are pre-filled; clear a field to use the server default.

Regenerate bindings after editing the proto: `./scripts/gen-proto.sh`.

---

## Seccomp Allowlist

**File:** `runtime/src/seccomp/filter.rs`

~130 syscalls explicitly allowed; default action = `KillProcess`.

To add a syscall:
```rust
let allowed_syscalls = [
    // ...existing...
    "your_new_syscall",  // add here
];
```

Rebuild worker: `cd runtime && cargo build --bin workerd`

---

## Logging

- **Worker:** plain-text `INFO` to stderr (no `RUST_LOG` filtering yet).
- **API:** stdlib `log` to stderr (all `log.Printf` emitted).
- **Structured JSON logging:** not implemented yet (deferred).

---

## Database

**Postgres DSN format:**
```
postgres://user:password@host:port/database?sslmode=disable
```

**Migrations:** `api/migrations/0001_init_schema.up.sql` — run automatically on API startup if `DATABASE_URL` set.

---

## Production Hardening

For production deployments, **must** set:

```bash
# .env.prod (example)
POSTGRES_PASSWORD=strong_random_password_here
DATABASE_URL=postgres://user:strong_random_password_here@db:5432/ide_runtime?sslmode=require
REDIS_ADDR=redis:6379
CORS_ORIGIN=https://yourdomain.com
COOKIE_SECURE=true
COOKIE_MAX_AGE=3600  # 1 hour
DB_MAX_CONNS=20
SHUTDOWN_TIMEOUT=30s
LIMITS_MAX_MEMORY_BYTES=536870912
```

And use Docker secrets or external secret manager instead of `.env` file.
Keep Redis on an internal network with AOF `everysec` and `maxmemory-policy noeviction`;
the Compose files configure this by default. If you set `REDIS_PASSWORD`, configure
Redis `requirepass` to the same value (the default Compose Redis has no password).

---

## Remaining Hardcoded Values

| Location | Value | Notes |
|----------|-------|-------|
| `runtime/src/runtime/child_bootstrap.rs` | Tmpfs size `64 * 1024 * 1024` (64 MB) | Could be per-request/global |
| `runtime/src/bin/workerd.rs` | Listen `0.0.0.0:50051` | Fixed; not yet env-configurable |

Per-request limits, CORS origin, cookie `Secure`, worker concurrency, and session
TTL are now configurable (see above).
