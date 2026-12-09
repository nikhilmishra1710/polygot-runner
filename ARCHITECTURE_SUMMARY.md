# Polyglot Execution Platform — Architecture Summary

A one-screen orientation. Detailed diagrams live in [`docs/architecture.md`](docs/architecture.md); complexity data lives in [`docs/analysis/complexity.md`](docs/analysis/complexity.md).

## System at a Glance

```mermaid
flowchart LR
    WEB["React Web IDE"]

    subgraph API["Go API gateway"]
        HTTP["HTTP + WebSocket"]
        SCHED["Scheduler<br/>leases · retries · recovery"]
        STORE["ExecutionStore"]
        QUEUE["ExecutionQueue"]
    end

    PG[("PostgreSQL")]
    REDIS[("Redis")]

    subgraph WORKER["Rust workerd"]
        GRPC["gRPC :50051"]
        ENGINE["Execution engine"]
        SANDBOX["Linux sandbox"]
    end

    WEB -->|"REST + WebSocket"| HTTP
    HTTP --> SCHED
    SCHED --> STORE
    SCHED --> QUEUE
    STORE <--> PG
    QUEUE <--> REDIS
    SCHED -->|"gRPC"| GRPC
    GRPC --> ENGINE --> SANDBOX
```

The Go API is the control plane (auth, durable execution records, queueing, WebSocket fan-out). The Rust worker is the data plane and is the only component that prepares, compiles, or executes user code. PostgreSQL is the source of truth; Redis only orders/leases work.

## Status

**Phase 7 — Redis-backed FIFO execution queue: COMPLETE.**

Implemented:

- Rust worker: execution engine, ephemeral workspaces, Python/C++ runtimes, sandboxed process runner, gRPC server (`runtime/`).
- Go API: authentication, execution create/get/list/cancel, cursor-replayed WebSocket streaming, Postgres and in-memory stores, FIFO queue with leases/retries/recovery (`api/`).
- Web IDE: Monaco editor, language rail, live output, history, configurable limits (`web/`).
- Queue: Redis as production backend with atomic Lua scripts; in-memory fallback only when `REDIS_ADDR` is unset. Priority scheduling and dead-letter handling are deferred.

Current isolation actually enforced by the launch path:

- User, mount, PID, UTS, IPC, and network namespaces (PID namespace uses a double fork: PID 1 reaper + PID 2 payload).
- Sandbox hostname is `sandbox`; the network namespace contains only a loopback interface.
- `pivot_root` with read-only system binds, tmpfs `/tmp`, writable `/workspace`.
- cgroups v2 `memory.max` and `pids.max`; OOM classification.
- `RLIMIT_CPU`, `RLIMIT_FSIZE`, `RLIMIT_NOFILE`, wall-clock timeout.
- seccomp profile split (compile vs execute) with kill-on-violation default; `clone` filtered to block namespace flags; `clone3` returns `ENOSYS`; dangerous syscalls (`mount`, `umount2`, `pivot_root`, `chroot`, `unshare`, `setns`, `memfd_create`) removed from execute profile.
- `PR_SET_NO_NEW_PRIVS`, `PR_SET_PDEATHSIG`, process-group cleanup.
- Capability reduction: bounding, permitted, effective, inheritable, and ambient sets zeroed; `SECBIT_NOROOT|SECBIT_NOROOT_LOCKED` set before `PR_SET_NO_NEW_PRIVS`.
- Compose places the worker on a dedicated internal network shared only with the API; Postgres and Redis are not reachable from the worker.

## Documentation Index

| Document | Contents |
| --- | --- |
| [`docs/architecture.md`](docs/architecture.md) | System context, lifecycle sequence, state machine, backend components, scheduler path, runtime pipeline, sandbox launch path, deployment topology |
| [`docs/execution-flow.md`](docs/execution-flow.md) | Step-by-step execution lifecycle and failure handling |
| [`docs/configuration.md`](docs/configuration.md) | Environment variables and queue tuning |
| [`docs/api.md`](docs/api.md) | REST and WebSocket contract |
| [`docs/operations.md`](docs/operations.md) | Deployment, health, and recovery |
| [`docs/analysis/complexity.md`](docs/analysis/complexity.md) | Trailmark-generated high-complexity worklist |
| [`docs/decisions/`](docs/decisions/) | Architecture decision records |
| [`docs/roadmap.md`](docs/roadmap.md) | Phase breakdown and remaining work |

## Next Phases

- **Phase 8:** distributed workers, registration/discovery, load balancing, failure detection.
- **Phase 9:** log persistence and archival.
- **Phase 10:** production metrics, monitoring, artifact/cache persistence, execution caching.
- **Queue follow-ups:** priority scheduling, distributed capacity-aware dispatch, and dead-letter handling.
- **Security follow-ups:** worker privilege/cgroup delegation, gRPC authentication/TLS, and API hardening.

## Build and Test

```bash
# Runtime worker
cd runtime && cargo build && cargo test
cd runtime && cargo fmt --check && cargo clippy -- -D warnings

# API gateway
cd api && go build ./... && go test -race ./...

# Web IDE
cd web && npm install && npm test && npm run build

# Full stack
docker compose up
```
