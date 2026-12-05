# Architecture

## Components

The platform consists of four primary components.

### Worker

Language: Rust

Responsible for:

* Workspace creation
* Compilation
* Execution
* Sandboxing
* Resource isolation
* Log collection

The worker is the only component allowed to execute user code.

Implemented in the `runtime/` directory as the `workerd` binary (gRPC server on `:50051`).

---

### API

Language: Go

Responsibilities:

* Authentication (signup/login/verify, session cookies)
* Job submission and status
* WebSocket log streaming with multi-tab fan-out
* Persistence (Postgres or in-memory)

The API never invokes compilers or interpreters directly. It forwards requests to the worker over gRPC.

Implemented in the `api/` directory.

---

### SDK

Language: Python (planned)

Provides a convenient interface for interacting with the API.

---

### Web IDE

Language: TypeScript / React

Provides an interactive browser-based development experience (Monaco editor, language rail, live output).

Implemented in the `web/` directory.

---

## Execution Pipeline

```
Request

↓

Workspace

↓

Language Runtime

↓

Sandbox

↓

Execution

↓

Result
```

Each stage has a single responsibility.

### Detailed Component Interaction

```
        ┌─────────────────┐
        │   Web IDE       │ ◄────┐
        └─────────────────┘      │
                 │               │
                 ▼               │
        ┌─────────────────┐      │
        │   Go API        │      │
        │ (auth, state,   │      │
        │  WS fan-out)    │      │
        └─────────────────┘      │
                 │               │
                 ▼               │
        ┌─────────────────┐      │
        │  gRPC (tonic)   │      │
        └─────────────────┘      │
                 │               │
                 ▼               │
        ┌─────────────────┐      │
        │  Rust Worker    │      │
        └─────────────────┘      │
                 │               │
        ┌────────▼─────────────┐ │
        │     Execution Request     │ │
        └─────────────┬─────────────┘ │
                        │               │
          ┌─────────────▼─────────────┐ │
          │   Workspace Manager       │ │
          │  (creates isolated env)   │ │
          └─────────────┬─────────────┘ │
                        │               │
          ┌─────────────▼─────────────┐ │
          │    Language Runtime       │ │
          │ (Python/C++ preparation)  │ │
          └─────────────┬─────────────┘ │
                        │               │
          ┌─────────────▼─────────────┐ │
          │   Sandbox Setup           │ │
          │ (namespaces, cgroups,     │ │
          │  seccomp, filesystem)     │ │
          └─────────────┬─────────────┘ │
                        │               │
          ┌─────────────▼─────────────┐ │
          │   Compile (if needed)     │ │
          └─────────────┬─────────────┘ │
                        │               │
          ┌─────────────▼─────────────┐ │
          │     Execute User Code     │ │
          └─────────────┬─────────────┘ │
                        │               │
          ┌─────────────▼─────────────┐ │
          │   Result Collection       │ │
          │  (output, exit code,      │ │
          │   resource usage)         │ │
          └─────────────┬─────────────┘ │
                        │               │
          ┌─────────────▼─────────────┐ │
          │  Cleanup & Teardown       │ │
          └─────────────┬─────────────┘ │
                        │               │
               ┌─────────────────┐      │
               │   Execution     │      │
               │   Report/Result │      │
               └─────────────────┘      │
                        │               │
                        ▼               │
               ┌─────────────────┐      │
               │  Stream back up │◄────┘
               │  (WS to client) │
               └─────────────────┘
```

### Sandbox Isolation Layers

```
User Process
     │
     ├──── Network Namespace (isolated network)
     │
     ├──── PID Namespace (isolated process tree, double-fork: PID 1 reaper + PID 2 payload)
     │
     ├──── UTS Namespace (isolated hostname)
     │
     ├──── IPC Namespace (isolated IPC)
     │
     ├──── Mount Namespace (isolated filesystem)
     │     ├──── pivot_root() to new rootfs
     │     ├──── read-only bind mounts (/bin /usr /lib /lib64 /etc)
     │     ├──── /proc and /dev mounts
     │     ├──── tmpfs for /tmp
     │     └──── writable /workspace bind
     │
     ├──── User Namespace (isolated user/group IDs)
     │     ├──── Maps to unprivileged user on host
     │     └──── Prevents privilege escalation
     │
     ├──── cgroups v2 (resource limits)
     │     ├──── memory.max (RAM limit)
     │     ├──── pids.max (process limit)
     │     └──── cpu.max (CPU time limit)
     │
     └──── seccomp (syscall filtering)
          ├──── Allowlist of safe syscalls (read, write, exit, etc.)
          └──── KillProcess default (ptrace, clone, mount, etc. blocked)
```

Current implementation includes:
- Workspace management (in `runtime/src/workspace/`)
- Language runtimes for Python and C++ (in `runtime/src/language/`)
- Sandbox using Linux namespaces, cgroups v2, seccomp, pivot_root (in `runtime/src/runtime/` and `runtime/src/sandbox/`)
- Execution engine coordinating the pipeline (in `runtime/src/engine/`)
- gRPC worker server (in `runtime/src/worker/grpc_server.rs`)

---

## Design Principles

* Separate orchestration from execution.
* Separate language logic from runtime logic.
* Every execution uses a temporary workspace.
* Every execution is isolated.
* The execution pipeline should remain language agnostic.

---

## Security Posture

The sandbox is built from Linux primitives directly (not Docker):

* **Namespaces**: user, mount, PID, UTS, IPC, network
* **cgroups v2**: memory, pids, CPU limits
* **seccomp**: allowlist with kill-on-violation default
* **pivot_root**: minimal rootfs with read-only system binds
* **Privilege dropping**: `PR_SET_NO_NEW_PRIVS` + unprivileged UID/GID mapping
* **Cleanup guarantees**: `PR_SET_PDEATHSIG` + cgroup `Drop` on teardown