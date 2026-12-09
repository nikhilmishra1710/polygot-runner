# Roadmap

## Phase 0

Project foundation.

* Repository setup
* Worker crate
* Module boundaries
* CI
* Documentation

**Status: COMPLETED**

---

## Phase 1

Execution engine.

* Workspace manager
* Process runner
* Execute local programs
* Language abstraction

**Status: COMPLETED**
- Workspace manager implemented in `runtime/src/workspace/`
- Process runner (NativeProcessRunner) implemented in `runtime/src/runtime/process_runner.rs`
- Language abstraction with Python and C++ runtimes in `runtime/src/language/`
- Execution engine coordinates the pipeline in `runtime/src/engine/`

---

## Phase 2

Linux namespaces.

* PID namespace
* Mount namespace
* UTS namespace
* IPC namespace
* Network namespace
* User namespace

**Status: COMPLETE**
- Implemented in `runtime/src/runtime/` and `runtime/src/sandbox/namespace.rs`:
  * User namespace support with uid/gid maps
  * Mount namespace with pivot_root
  * PID namespace with double-fork pattern
  * UTS namespace with sandbox hostname
  * IPC namespace
  * Network namespace with loopback only
- Integration coverage lives in `runtime/tests/namespace.rs`.
- cgroups v2 resource isolation is covered in Phase 3.

---

## Phase 3

Resource isolation.

* cgroups v2
* CPU limits
* Memory limits
* Process limits
* Timeouts

**Status: COMPLETED**
- Memory and pids limits applied via cgroups v2 in `runtime/src/cgroup/`
- CPU time, file size, and open file limits applied via `setrlimit` in `runtime/src/runtime/limits.rs`
- Wall-clock timeout handling in `runtime/src/runtime/process_runner.rs`

---

## Phase 4

Filesystem isolation.

* tmpfs
* bind mounts
* pivot_root
* ephemeral workspaces

**Status: COMPLETED**
- Filesystem isolation implemented in `runtime/src/runtime/`
  * Uses pivot_root to change root filesystem
  * Bind mounts for /proc and /dev
  * tmpfs for temporary storage
  * Ephemeral workspaces created per execution
  * Old root filesystem properly cleaned up

---

## Phase 5

Security hardening.

* seccomp
* capability dropping
* read-only filesystem
* no network

**Status: COMPLETE**
- seccomp profile split (compile vs execute) implemented in `runtime/src/seccomp/`
  * Compile profile allows additional syscalls (`memfd_create`, `sched_setaffinity`, `sched_setscheduler`)
  * Execute profile removes dangerous syscalls (`mount`, `umount2`, `pivot_root`, `chroot`, `unshare`, `setns`, `memfd_create`)
  * `clone` filtered to block namespace creation flags; `clone3` returns `ENOSYS`
- Capability dropping implemented in `runtime/src/runtime/child_bootstrap.rs`
  * Bounding, permitted, effective, inheritable, and ambient sets zeroed
  * `SECBIT_NOROOT|SECBIT_NOROOT_LOCKED` set via `PR_SET_SECUREBITS`
- Privilege reduction via user namespace and `PR_SET_NO_NEW_PRIVS`
- Read-only system binds via `pivot_root`
- Network isolation via a loopback-only network namespace
- Remaining work: worker cgroup delegation, and removing the worker's privileged Docker configuration

---

## Phase 6

Go API.

**Status: COMPLETED (implemented in code)**
- Authentication (signup/login/verify, bcrypt + session cookies) in `api/internal/api/handler.go`
- Job submission, status, list, cancel endpoints
- WebSocket log streaming with multi-tab fan-out in `api/internal/api/manager.go`
- Persistence via interchangeable Postgres and in-memory stores
- gRPC client bridging to the Rust worker (`workerd`)
- React web IDE (`web/`) with Monaco editor and live output

---

## Phase 7

Job queue.

**Status: COMPLETED (FIFO; priority deferred)**
- Redis-backed execution queue with an in-memory dev fallback
- FIFO scheduling by creation time; priority is not implemented yet
- DB state (`Queued`) remains the source of truth; Redis owns ordering, leases,
  retries, and wakeups
- Lease renewal, expired-lease reaping, and startup/sweeper recovery
- Retry only before a worker emits `STARTED`
- Queue-aware cancellation and WebSocket streaming while queued

---

## Phase 8

Distributed workers.

**Status: PLANNED**
- Horizontal worker scaling
- Load balancing
- Worker registration/discovery
- Fault tolerance

---

## Phase 9

Streaming logs.

**Status: PLANNED**
- Real-time log streaming from sandbox to client
- Log buffering and persistence
- Structured log format

---

## Phase 10

Production readiness.

* Metrics
* Monitoring
* Persistent storage
* Execution caching

**Status: IN PROGRESS**
- Prometheus metrics endpoint (planned)
- Health checks and monitoring (API `/healthz` + `/readyz`; worker `grpc.health.v1` — done)
- Graceful shutdown for API and worker (done)
- Persistent storage for artifacts (planned)
- Caching of frequently used dependencies/compiler installations (planned)

---

## Remaining Work & Enhancement Opportunities

Beyond the phase plan above, the following gaps and improvements were identified
during a full code review. They are roughly ordered by impact.

### Correctness / Security Gaps
- **`unwrap()` / `panic!` on hot paths.** `execution_engine.rs` and `main.rs`
  call `.unwrap()` on `runtime.prepare(...)` and file reads; a malformed request
  can panic the worker. Propagate `WorkerError` instead.
- **No per-user rate limiting / quotas.** A single user can monopolize workers.

### Robustness / Operations
- **Structured (JSON) log output** for production ingestion (currently plain text; deferred).
- **Worker listen address is fixed** (`0.0.0.0:50051`) — make it env-configurable.
- **Tmpfs size is fixed** (64 MB) — make it per-request/global.

### Language / Feature Expansion
- Add Rust, Go, Java, JavaScript runtimes behind the existing `LanguageRuntime` trait.
- **stdin is collected but not forwarded** to the child process in all paths — verify.

### Developer Experience
- **SDK** (Python/JS) for the REST/WebSocket API (currently only the web client).
- **Execution caching** for repeated dependency installs / compiled artifacts.
- **Prometheus metrics** and tracing (OpenTelemetry) across API → worker.

### Completed (previously listed here)
- **Per-request resource limits** — plumbed proto → API validation → worker mapping/clamp → web Limits popover.
- **CORS origin** — now `CORS_ORIGIN`.
- **Session cookie `Secure`** — now `COOKIE_SECURE`.
- **Worker concurrency limit** — now `WORKER_MAX_CONCURRENT` (semaphore).
- **Health/readiness endpoints** — API `/healthz`, `/readyz`; worker `grpc.health.v1`.
- **Graceful shutdown** — API and worker drain on `SIGINT`/`SIGTERM`.
- **Postgres pool** — tunable via `DB_*` envs and closed on shutdown.
