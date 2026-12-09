# Polyglot Execution Platform - Architecture Summary

## Current Implementation Status (as of 2026-12-05)

### COMPLETED COMPONENTS

#### Runtime Worker (`runtime/`)
- **Execution Engine** (`runtime/src/engine/`): Coordinates workspace creation, language selection, sandbox setup, compilation/execution, and result collection
- **Workspace Management** (`runtime/src/workspace/`): Creates isolated temporary directories for each execution
- **Language Runtimes** (`runtime/src/language/`):
  - PythonRuntime: Handles Python script preparation and execution
  - CppRuntime: Handles C++ compilation (g++) and execution (./a.out)
- **Sandbox Implementation** (`runtime/src/runtime/`):
  - **Namespaces**: User, Mount, PID, UTS, IPC, Network isolation
  - **Resource Control**: cgroups v2 for memory, pids, CPU limits
  - **Syscall Filtering**: seccomp with an allowlist of safe syscalls
  - **Filesystem Isolation**: pivot_root, read-only system binds, tmpfs for /tmp, writable /workspace
  - **Process Model**: Double-fork pattern (PID 1 reaper + PID 2 payload) for proper PID namespace initialization
  - **Privilege Dropping**: User namespace maps to an unprivileged UID/GID on host
- **Toolchain Abstraction** (`runtime/src/toolchain/`): Locates and manages compilers/interpreters
- **gRPC Worker Server** (`runtime/src/bin/workerd.rs`): tonic server on `:50051`
- **Testing Suite**: Unit and integration tests for all components

#### Go API Gateway (`api/`)
- **Authentication**: Signup/login/verify with bcrypt + SHA-256-hashed session tokens in HttpOnly cookies
- **Execution Lifecycle**: Create, get, list, cancel endpoints
- **WebSocket Streaming**: Cursor-based replay + fan-out to multiple browser tabs
- **Persistence**: Interchangeable Postgres and in-memory stores with a strict terminal-state state machine
- **gRPC Client**: Bridges HTTP/WebSocket clients to the Rust worker

#### Web IDE (`web/`)
- **Monaco Editor** with resizable panels (language rail, editor, output)
- **Auth Gating**: Login/signup routes + protected `/ide`
- **Live Output**: WebSocket-driven stdout/stderr streaming

### DOCUMENTATION

#### Core Documentation
- `README.md`: Overview, architecture, build/test/run for all tiers
- `docs/architecture.md`: High-level architecture with component diagrams
- `docs/development.md`: Build, test, and development workflow
- `docs/roadmap.md`: Phase tracking (0-7 COMPLETED) + remaining work
- `docs/execution-flow.md`: Step-by-step execution lifecycle with error handling

#### Decision Records (`docs/decisions/`)
- `0001-runtime-language.md`: Language runtime separation via trait interface
- `0002-sandbox-approach.md`: Linux primitives vs Docker container approach
- `0003-execution-engine-design.md`: Modular execution engine architecture
- `0004-process-model.md`: Double-fork pattern for sandbox initialization
- `0005-resource-limits.md`: cgroups v2 resource limiting strategy
- `0006-language-selection.md`: Rust selection for memory safety and performance
- `0007-compilation-execution-separation.md`: Separate sandboxed compilation/execution phases

### PLANNED COMPONENTS (Future Work)

#### Phase 7: Job Queue System (COMPLETED)
- Redis-backed FIFO queue with in-memory development fallback
- Durable execution state, leases, retries, recovery, and cancellation
- Priority scheduling remains deferred
- Dead letter handling remains deferred; exhausted jobs are marked `FAILED`

#### Phase 8: Distributed Workers
- Worker registration and discovery
- Load balancing and horizontal scaling
- Fault tolerance and failure detection

#### Phase 9: Log Persistence & Archival
- Structured log formats (JSON, etc.)
- Log persistence and archival

#### Phase 10: Production Readiness
- Prometheus metrics endpoint
- Health checks and monitoring
- Persistent storage for artifacts and caches
- Execution caching for frequently used dependencies

### REPOSITORY STRUCTURE

```
api/            Go API gateway (IMPLEMENTED)
runtime/        Rust execution engine + sandbox (IMPLEMENTED)
web/            React + TypeScript web IDE (IMPLEMENTED)
proto/          Shared gRPC contract
deployment/     Docker & Docker Compose manifests
docs/           Design documents (UPDATED)
scripts/        Development scripts
```

### BUILD AND TEST

```bash
# Runtime worker
cd runtime && cargo build && cargo test
cd runtime && cargo fmt --check && cargo clippy -- -D warnings

# API gateway
cd api && go build ./... && go test ./...

# Web IDE
cd web && npm run build && npm test

# Full stack
docker-compose up
```

### CURRENT CAPABILITIES

The platform can currently:
1. Accept execution requests via CLI, HTTP, or WebSocket
2. Authenticate users with session cookies
3. Create isolated workspaces using Linux namespaces
4. Apply resource limits via cgroups v2
5. Enforce security policies via seccomp and user namespaces
6. Prepare and execute Python scripts
7. Compile and execute C++ programs
8. Capture stdout, stderr, exit codes, and resource usage
9. Stream output live to multiple browser tabs
10. Properly clean up all sandbox resources after execution
11. Handle both successful executions and various failure modes (timeouts, OOM, cancellation, compilation errors)

### SECURITY FEATURES IMPLEMENTED

- **Process Isolation**: PID namespace separates process trees (double-fork, PID 1 reaper)
- **Filesystem Isolation**: Mount namespace with pivot_root prevents host filesystem access
- **Network Isolation**: Network namespace provides an isolated network stack
- **Privilege Separation**: User namespace maps to an unprivileged UID/GID on host
- **Resource Limits**: cgroups v2 constrains memory, pids, CPU
- **Syscall Filtering**: seccomp allowlist blocks dangerous syscalls
- **Cleanup Guarantees**: cgroup `Drop` + `PR_SET_PDEATHSIG` tear down all resources after execution

The platform is ready for the next phases of development, beginning with distributed workers (Phase 8).