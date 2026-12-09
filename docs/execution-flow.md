# Execution Flow

This document describes the step-by-step execution flow of user code through the polyglot execution platform.

## Request Lifecycle

```
┌─────────────────┐    ┌──────────────────┐    ┌──────────────────┐
│   Web IDE /     │    │   Go API         │    │   Rust Worker    │
│   REST client   │───►│  (auth, state,   │───►│  (workerd,       │
│                 │    │   WS fan-out)    │    │   gRPC :50051)   │
└─────────────────┘    └──────────────────┘    └──────────────────┘
           │                         │                        │
           ▼                         ▼                        ▼
┌─────────────────┐    ┌──────────────────┐    ┌──────────────────┐
│  Execution      │    │  Persist job     │    │  Claim queued    │
│  Request        │    │  (Queued state)  │    │  job + lease     │
└─────────────────┘    └──────────────────┘    └──────────────────┘
           │                         │                        │
           ▼                         ▼                        ▼
┌─────────────────┐    ┌──────────────────┐    ┌──────────────────┐
│ Workspace       │    │ Language         │    │ Sandbox Setup    │
│ Creation        │    │ Runtime Selection│    │ (Namespaces,     │
│ (temp dir)      │    │ (Python/C++/etc) │    │  Cgroups, Seccomp)│
└─────────────────┘    └──────────────────┘    └──────────────────┘
           │                         │                        │
           ▼                         ▼                        ▼
┌─────────────────┐    ┌──────────────────┐    ┌──────────────────┐
│ Compile (if     │    │ Execute User     │    │ Result Collection│
│ needed)         │    │ Code             │    │ (stdout, stderr, │
│                 │    │                  │    │  exit code, etc) │
└─────────────────┘    └──────────────────┘    └──────────────────┘
           │                         │                        │
           ▼                         ▼                        ▼
┌─────────────────┐    ┌──────────────────┐    ┌──────────────────┐
│ Cleanup &       │    │ Stream events    │    │ Update job state │
│ Teardown        │    │ to API (gRPC)    │    │ & notify clients │
└─────────────────┘    └──────────────────┘    └──────────────────┘
```

## Detailed Step-by-Step Process

### 1. Request Submission
- User submits code via Web IDE or REST API (`POST /v1/executions`)
- Request includes: language, source files, stdin
- The request must include the language entry file (`main.py` or `main.cpp`)
- API authenticates the session cookie, creates a job ID (UUID), and persists the
  job in the `Queued` state
- API enqueues the job. Redis is the queue in production; an in-memory FIFO queue
  is used only when `REDIS_ADDR` is unset
- Jobs are ordered FIFO by creation time. Priority is not implemented yet
- The WebSocket connection stays open while the job is `Queued`

### 2. Worker Assignment
- A scheduler worker claims the job atomically from the queue, acquires a lease,
  transitions it to `Running`, and renews the lease while executing
- The API forwards the request to the Rust worker over gRPC (`Execute` streaming RPC)
- If a worker fails before the worker emits `Started`, the scheduler retries up to
  `QUEUE_MAX_ATTEMPTS` with `QUEUE_RETRY_BACKOFF`
- Once `Started` is emitted, stream or worker failures are terminal (`Failed`)

### 3. Workspace Creation
- WorkspaceManager creates an isolated temporary directory
- Source files are written to the workspace

### 4. Language Runtime Selection
- ExecutionEngine selects the appropriate LanguageRuntime based on language
- Examples: PythonRuntime, CppRuntime

### 5. Sandbox Setup
- LanguageRuntime prepares an ExecutionPlan
- Sandbox isolation currently applied:
  - User namespace (privilege separation)
  - Mount namespace (filesystem isolation via pivot_root)
  - PID namespace (process tree isolation, double-fork)
  - UTS namespace with sandbox hostname
  - IPC namespace
  - Network namespace with only loopback; no worker or external routes
  - cgroups v2 (memory and pids limits)
  - `RLIMIT_CPU`, `RLIMIT_FSIZE`, `RLIMIT_NOFILE`, and a wall-clock timeout
  - Seccomp profile split (compile vs execute) with kill-on-violation default; `clone` filtered to block namespace flags; `clone3` returns `ENOSYS`; dangerous syscalls (`mount`, `umount2`, `pivot_root`, `chroot`, `unshare`, `setns`, `memfd_create`) removed from execute profile.
  - `PR_SET_NO_NEW_PRIVS`, `PR_SET_PDEATHSIG`
  - Capability reduction: bounding, permitted, effective, inheritable, and ambient sets zeroed; `SECBIT_NOROOT|SECBIT_NOROOT_LOCKED` set before `PR_SET_NO_NEW_PRIVS`

See [`architecture.md`](architecture.md#current-isolation-matrix) for the full
isolation matrix and the remaining hardening work.

### 6. Compilation (If Needed)
- For compiled languages (C++), the compiler runs in the same sandboxed environment
- Every `.cpp` file in the workspace is compiled and linked together
- Compilation errors are captured and returned immediately

### 7. Execution
- User code executes in the fully isolated sandbox
- Stdout, stderr captured and streamed live
- Resource usage monitored (CPU, memory, pids)
- Execution terminates on:
  - Normal exit
  - Resource limit exceeded (OOM, wall-time timeout, CPU limit)
  - Seccomp violation
  - Client cancellation

### 8. Result Collection
- ExecutionReport generated with:
  - Exit code / termination reason
  - Captured stdout/stderr
  - Resource usage statistics
- Events are streamed to the API over gRPC and persisted

### 9. Cleanup
- Sandbox torn down (cgroup removed, namespaces released)
- Workspace directory deleted
- Queue lease is completed and the processing entry is removed

### 10. Response
- API persists the final state and wakes all subscribed WebSocket clients
- Web IDE replays events from its cursor and displays output
- A startup/sweeper recovery pass re-enqueues DB `Queued` jobs missing from the
  queue and fails DB `Running` jobs that no longer hold a live Redis lease

## Error Handling Paths

```
┌─────────────────┐    ┌──────────────────┐    ┌──────────────────┐
│ Invalid Request │    │ Compilation      │    │ Sandbox Setup    │
│ (API Validation)│───►│ Failure          │───►│ Failure          │
└─────────────────┘    └──────────────────┘    └──────────────────┘
          │                         │                        │
          ▼                         ▼                        ▼
┌─────────────────┐    ┌──────────────────┐    ┌──────────────────┐
│ 400 to User     │    │ Return Error     │    │ Return Error     │
└─────────────────┘    └──────────────────┘    └──────────────────┘
```

```
┌──────────────────┐    ┌──────────────────┐    ┌──────────────────┐
│ Execution        │    │ Resource Limit   │    │ Client Cancel    │
│ Failure          │    │ Exceeded         │    │ (WS disconnect)  │
└──────────────────┘    └──────────────────┘    └──────────────────┘
          │                         │                        │
          ▼                         ▼                        ▼
┌──────────────────┐    ┌──────────────────┐    ┌──────────────────┐
│ State = Failed   │    │ State = Failed   │    │ State = Cancelled│
│ (terminal)       │    │ (terminal)       │    │ (terminal)       │
└──────────────────┘    └──────────────────┘    └──────────────────┘
```

The store enforces a strict terminal-state machine so a lagging worker goroutine
cannot overwrite a `Cancelled` job with `Failed`.