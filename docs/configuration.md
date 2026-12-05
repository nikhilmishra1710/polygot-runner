# Configuration Reference

Complete list of configurable knobs across all components.

---

## Environment Variables

### API Gateway (`api/cmd/server/main.go`)

| Variable | Default | Required | Description |
|----------|---------|----------|-------------|
| `WORKER_ADDR` | `worker:50051` | No | gRPC address of Rust worker (`workerd`) |
| `API_ADDR` | `0.0.0.0:8080` | No | HTTP listen address for REST + WebSocket |
| `DATABASE_URL` | *(unset)* | No | Postgres DSN (e.g., `postgres://user:pass@host:5432/db?sslmode=disable`). Unset → in-memory store |
| `CORS_ORIGIN` | `http://localhost:5173` | No | CORS `Access-Control-Allow-Origin` for web |
| `COOKIE_SECURE` | `false` | No | Set `true` behind HTTPS (required for production) |
| `COOKIE_MAX_AGE` | `86400` | No | Session cookie TTL in seconds (default 24h) |

### Web IDE (`web/` — build-time via `VITE_*`)

| Variable | Default | Description |
|----------|---------|-------------|
| `VITE_API_URL` | `http://localhost:8080/v1` | Base URL for REST + WebSocket (embedded at build time) |

### Worker (`runtime/src/bin/workerd.rs`)

| Variable | Default | Description |
|----------|---------|-------------|
| `RUST_LOG` | `info` | Tracing log filter (e.g., `debug`, `runtime_worker=trace`) |

### PostgreSQL (`docker-compose.yml`)

| Variable | Default | Description |
|----------|---------|-------------|
| `POSTGRES_USER` | `ide_user` | Database user |
| `POSTGRES_PASSWORD` | *(required)* | Database password — **no default** |
| `POSTGRES_DB` | `ide_runtime` | Database name |
| `POSTGRES_PORT` | `5432` | Host port mapping |

### Port Mappings (all optional)

| Variable | Default | Service |
|----------|---------|---------|
| `POSTGRES_PORT` | `5432` | postgres |
| `WORKER_PORT` | `50051` | worker gRPC |
| `API_PORT` | `8080` | API HTTP |
| `WEB_PORT` | `5173` | Web dev server |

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

## Hardcoded Values (Remaining)

| Location | Value | Should Be Configurable |
|----------|-------|------------------------|
| `runtime/src/runtime/child_bootstrap.rs:70` | Tmpfs size `64 * 1024 * 1024` (64 MB) | Yes — per-request or global |
| `runtime/src/model/resource_limits.rs:15-25` | Default limits: 10s wall/CPU, 256MB, 64 pids | **Per-request limits via proto not plumbed** |
| `runtime/src/worker/grpc_server.rs:160` | `ResourceLimits::default()` hardcoded | **Per-request limits via proto not plumbed** |
| `runtime/src/bin/workerd.rs:22` | Worker listen `0.0.0.0:50051` fixed | Yes — env var |

---

## Per-Request Resource Limits (Known Gap)

The gRPC proto **already has** a `ResourceLimits` message but it's **not plumbed** through:

1. `proto/execution.proto` — add `ResourceLimits limits = 4;` to `ExecuteRequest`
2. `runtime/src/worker/grpc_server.rs:160` — map `req.limits` instead of `ResourceLimits::default()`
3. `runtime/src/model/resource_limits.rs` — ensure `From<Proto>` impl exists
4. Regenerate: `./scripts/gen-proto.sh`

Until this is done, **all executions use the same hardcoded defaults**.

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

## Tracing / Log Level

**Worker:** controlled by `RUST_LOG` env var (tracing-subscriber `EnvFilter`)

```bash
# Examples
RUST_LOG=info                           # default
RUST_LOG=debug                          # verbose
RUST_LOG=runtime_worker=trace,tokio=info  # module-specific
```

**API:** uses stdlib `log` — no level filtering (all `log.Printf` emitted).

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
CORS_ORIGIN=https://yourdomain.com
COOKIE_SECURE=true
COOKIE_MAX_AGE=3600  # 1 hour
RUST_LOG=info
```

And use Docker secrets or external secret manager instead of `.env` file.

---

## Summary: What to Externalize Next

Priority order:
1. **Per-request resource limits** (proto → worker) — core feature
2. **Tmpfs size** (worker) — workload-dependent
3. **Worker listen address** — currently fixed
4. **Session TTL** — now configurable via `COOKIE_MAX_AGE` ✓
5. **CORS origin** — now configurable via `CORS_ORIGIN` ✓
6. **Cookie `Secure` flag** — now configurable via `COOKIE_SECURE` ✓