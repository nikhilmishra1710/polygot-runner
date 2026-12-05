# Configuration Reference

Complete list of configurable knobs across all components.

---

## Environment Variables

### API Gateway (`api/cmd/server/main.go`)

| Variable | Default | Required | Description |
|----------|---------|----------|-------------|
| `WORKER_ADDR` | `127.0.0.1:50051` | No | gRPC address of Rust worker (`workerd`) |
| `API_ADDR` | `0.0.0.0:8080` | No | HTTP listen address for REST + WebSocket |
| `DATABASE_URL` | *(unset)* | No | Postgres DSN (e.g., `postgres://user:pass@host:5432/db?sslmode=disable`). Unset → in-memory store |

### Web IDE (`web/.env` or build-time)

| Variable | Default | Description |
|----------|---------|-------------|
| `VITE_API_URL` | `http://localhost:8080/v1` | Base URL for REST + WebSocket (embedded at build time) |

### Worker (`runtime/src/bin/workerd.rs`)

| Variable | Default | Description |
|----------|---------|-------------|
| *(none)* | — | Listens on `0.0.0.0:50051` fixed; no env vars currently |

---

## Hardcoded Values (Need Externalization)

| Location | Value | Should Be Configurable |
|----------|-------|------------------------|
| `api/cmd/server/main.go:156` | CORS `Access-Control-Allow-Origin: http://localhost:5173` | Yes — per-deployment origin |
| `api/internal/api/handler.go:312` | Cookie `Secure: false` | Yes — must be `true` behind TLS |
| `api/internal/api/handler.go:310` | Cookie `MaxAge: 24h` | Yes — session TTL |
| `runtime/src/runtime/child_bootstrap.rs:70` | Tmpfs size `64 * 1024 * 1024` (64 MB) | Yes — per-request or global |
| `runtime/src/model/resource_limits.rs:15-25` | Default limits: 10s wall/CPU, 256MB, 64 pids | **Per-request limits via proto not plumbed** (see below) |
| `runtime/src/worker/grpc_server.rs:160` | `ResourceLimits::default()` hardcoded | **Per-request limits via proto not plumbed** |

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

## Docker Compose Override Example

```yaml
# docker-compose.override.yml
services:
  api:
    environment:
      - DATABASE_URL=postgres://prod_user:prod_pass@prod-db:5432/ide_runtime?sslmode=require
      - WORKER_ADDR=worker:50051
      - API_ADDR=0.0.0.0:8080
    # Add CORS override via code change (not env yet)

  worker:
    # No env vars currently

  web:
    environment:
      - VITE_API_URL=https://api.yourdomain.com/v1
```

---

## Summary: What to Externalize Next

Priority order:
1. **CORS origin** (API) — blocker for non-localhost deploy
2. **Cookie `Secure` flag** (API) — security requirement for HTTPS
3. **Per-request resource limits** (proto → worker) — core feature
4. **Tmpfs size** (worker) — workload-dependent
5. **Session TTL** (API) — policy-dependent
6. **Worker listen address** — currently fixed
