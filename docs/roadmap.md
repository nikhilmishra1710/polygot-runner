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

**Status: COMPLETED**
- Implemented in `runtime/src/runtime/` with:
  * User namespace support
  * Mount namespace with pivot_root
  * PID namespace with double-fork pattern
  * UTS namespace (hostname)
  * IPC namespace
  * Network namespace
  * cgroups v2 for resource isolation

---

## Phase 3

Resource isolation.

* cgroups v2
* CPU limits
* Memory limits
* Process limits
* Timeouts

**Status: COMPLETED**
- Resource limits applied via cgroups v2 in `runtime/src/runtime/limits.rs`
- Wall time, CPU time, memory, pids, file size, and open file limits enforced
- Timeout handling in `runtime/src/runtime/process_runner.rs`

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

**Status: COMPLETED**
- seccomp filtering implemented in `runtime/src/runtime/seccomp.rs`
  * Whitelists essential syscalls
  * Blocks dangerous syscalls (execve at wrong times, ptrace, etc.)
- Capability dropping implemented via user namespace (running as non-root inside sandbox)
- Read-only filesystem considerations (can be enhanced)
- Network isolation via network namespace (no external access)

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

**Status: PLANNED**
- Implementation of job queuing system
- Prioritization and scheduling
- Persistence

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

**Status: PLANNED**
- Prometheus metrics endpoint
- Health checks and monitoring
- Persistent storage for artifacts
- Caching of frequently used dependencies/compiler installations

---

## Remaining Work & Enhancement Opportunities

Beyond the phase plan above, the following gaps and improvements were identified
during a full code review. They are roughly ordered by impact.

### Correctness / Security Gaps
- **Per-request resource limits are ignored.** `runtime/src/worker/grpc_server.rs`
  hardcodes `ResourceLimits::default()` when mapping the proto request, so client
  supplied limits never reach the sandbox. Plumb `limits` through
  `proto/execution.proto` and map them in `map_proto_to_internal`.
- **CORS origin is hardcoded** to `http://localhost:5173` in
  `api/cmd/server/main.go`. Make it configurable via env for non-local deploys.
- **Session cookie is not `Secure`.** `Secure: false` in `handler.go` allows the
  cookie over plain HTTP. Gate on `TLS`/env.
- **`unwrap()` / `panic!` on hot paths.** `execution_engine.rs` and `main.rs`
  call `.unwrap()` on `runtime.prepare(...)` and file reads; a malformed request
  can panic the worker. Propagate `WorkerError` instead.
- **No per-user rate limiting / quotas.** A single user can monopolize workers.

### Robustness / Operations
- **No health/readiness endpoint** (e.g. `/healthz`, `/readyz`) for the API or worker.
- **No graceful shutdown** for the Go API or `workerd` (drain in-flight jobs).
- **Worker has no concurrency limit** — every gRPC call spawns a blocking task
  with no bound on simultaneous sandboxes.
- **Postgres pool is never closed** and has no max-connection tuning.

### Language / Feature Expansion
- Add Rust, Go, Java, JavaScript runtimes behind the existing `LanguageRuntime` trait.
- **stdin is collected but not forwarded** to the child process in all paths — verify.
- **Structured (JSON) log output** for production ingestion (currently plain text).

### Developer Experience
- **SDK** (Python/JS) for the REST/WebSocket API (currently only the web client).
- **Execution caching** for repeated dependency installs / compiled artifacts.
- **Prometheus metrics** and tracing (OpenTelemetry) across API → worker.
