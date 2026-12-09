# Architecture

This document is the detailed, diagram-first view of the platform. For the one-screen summary, see [../ARCHITECTURE_SUMMARY.md](../ARCHITECTURE_SUMMARY.md). For generated complexity data, see [analysis/complexity.md](analysis/complexity.md).

## 1. System Context

The platform has two very different halves:

- **Control plane (Go API):** authentication, durable execution records, queueing, leases, recovery, and WebSocket fan-out. It never executes user code.
- **Data plane (Rust worker):** the only process allowed to prepare, compile, and execute user code. It talks to the API over gRPC.

```mermaid
flowchart LR
    subgraph Browser["Browser"]
        IDE["React Web IDE<br/>Monaco editor · history · limits"]
    end

    subgraph Control["Go API gateway"]
        HTTP["HTTP API<br/>auth · executions · cancel"]
        WS["WebSocket broker<br/>replay + multi-tab fan-out"]
        SCHED["Scheduler<br/>workers · leases · reaper · sweeper"]
        STORE["ExecutionStore<br/>records · events · results"]
        QUEUE["ExecutionQueue<br/>FIFO + leases"]
    end

    subgraph Services["Stateful services"]
        PG[("PostgreSQL")]
        REDIS[("Redis")]
    end

    subgraph Data["Rust worker · workerd"]
        GRPC["gRPC ExecutionService<br/>health + concurrency semaphore"]
        ENG["ExecutionEngine"]
        SBX["Linux sandbox<br/>namespaces · cgroups v2 · seccomp"]
    end

    IDE -->|"REST over HTTPS"| HTTP
    IDE <-->|"WebSocket"| WS
    HTTP --> STORE
    HTTP --> QUEUE
    WS --> STORE
    SCHED <--> QUEUE
    SCHED <--> STORE
    STORE <--> PG
    QUEUE <--> REDIS
    SCHED -->|"Execute stream (gRPC)"| GRPC
    GRPC --> ENG
    ENG --> SBX
```

**Trust boundaries**

- The browser and all execution input are untrusted.
- The API is trusted for orchestration but is deliberately kept out of the execution path.
- The worker is the privileged component. In Compose it runs with `privileged: true`, `cgroup: host`, and a writable host cgroup mount. It joins only the internal `worker` network, so it has no direct path to Postgres or Redis.
- PostgreSQL is the source of truth for execution state and events. Redis only owns queue ordering, delayed retries, and leases. Losing Redis must not lose durable job state.

## 2. Execution Lifecycle

An execution moves from creation through queueing to a terminal state. The WebSocket stream stays open while the job is `QUEUED` or `RUNNING` and closes after a terminal state is persisted.

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant A as Go API
    participant S as ExecutionStore
    participant Q as ExecutionQueue
    participant C as Scheduler
    participant W as Rust worker
    participant X as Linux sandbox

    B->>A: POST /v1/executions
    A->>A: RequireAuth + ValidateExecutionRequest
    A->>S: CreateExecution(state=QUEUED)
    A->>Q: Enqueue(id, createdAt)
    A-->>B: 202 Accepted {id}
    B->>A: WS /v1/executions/{id}/stream
    A->>S: GetEvents + Get
    A-->>B: replay existing events

    C->>Q: Claim(owner, lease)
    C->>S: UpdateState(RUNNING)
    C->>W: Execute(request) gRPC stream
    W->>X: prepare workspace + sandbox
    X-->>W: stdout / stderr / exit
    W-->>C: ExecutionEvent stream
    C->>S: AppendEvent(event)
    C->>A: Notify(id)
    A-->>B: WebSocket event

    X-->>W: process exit + metrics
    W-->>C: FINISHED(result)
    C->>S: UpdateState(COMPLETED, result)
    C->>Q: Complete(id)
    A->>S: Get shows terminal state
    A-->>B: final event + close
```

### State machine

```mermaid
stateDiagram-v2
    [*] --> QUEUED: create
    QUEUED --> RUNNING: claim + mark started
    QUEUED --> QUEUED: retry before STARTED
    QUEUED --> CANCELLED: cancel before claim
    QUEUED --> FAILED: enqueue error / retries exhausted
    RUNNING --> COMPLETED: FINISHED event
    RUNNING --> FAILED: stream error after STARTED
    RUNNING --> FAILED: timeout / OOM / lease lost
    RUNNING --> CANCELLED: cancel active job
    COMPLETED --> [*]
    FAILED --> [*]
    CANCELLED --> [*]
```

### Queue semantics

- FIFO only. Priority scheduling is deferred.
- Redis keeps `ready`, `delayed`, and `processing` ordered sets plus job metadata. The API uses Lua scripts so claim/renew/requeue/complete are atomic.
- A claim creates a lease. A background reaper requeues jobs whose lease expired before `STARTED` and fails jobs that had already started.
- Retries happen only before the worker emits `STARTED`. Once started, a worker or stream failure is terminal.
- A worker that loses its lease must not call `Complete`; the reaper owns the job at that point.
- Cancellation persists `CANCELLED` first, which prevents the dying execution goroutine from overwriting it with `FAILED`, then cancels the worker context and removes the queue entry.

## 3. Backend Architecture

The Go API is split into HTTP, orchestration, ports, and adapters. `cmd/server/main.go` wires everything and owns startup/shutdown.

```mermaid
flowchart TB
    subgraph Entry["cmd/server"]
        MAIN["main<br/>env · migrations · wiring · shutdown"]
    end

    subgraph Surface["HTTP + WebSocket surface"]
        MUX["ServeMux<br/>/v1/* · /healthz · /readyz"]
        AUTH["RequireAuth<br/>session cookie"]
        HANDLER["Handler<br/>create · list · get · stream · cancel · auth"]
        VALIDATE["ValidateExecutionRequest"]
    end

    subgraph Orchestration["Orchestration"]
        MANAGER["ExecutionManager<br/>listeners · cancels · replay notify"]
        SCHED["Scheduler<br/>worker · reaper · sweeper"]
    end

    subgraph Ports["Ports"]
        QI["ExecutionQueue"]
        SI["ExecutionStore"]
        CLIENT["ExecutionServiceClient"]
    end

    subgraph Adapters["Adapters"]
        MQ["MemoryQueue"]
        RQ["RedisQueue<br/>Lua · ready/delayed/processing"]
        MS["InMemoryStore"]
        PS["PostgresExecutionStore"]
    end

    PG[("PostgreSQL")]
    REDIS[("Redis")]
    WORKER["Rust workerd<br/>gRPC :50051"]

    MAIN --> MUX
    MAIN --> MANAGER
    MAIN --> SCHED
    MUX --> AUTH
    AUTH --> HANDLER
    HANDLER --> VALIDATE
    HANDLER --> MANAGER
    HANDLER --> SCHED
    MANAGER --> SI
    SCHED --> QI
    SCHED --> SI
    SCHED --> CLIENT
    MQ -.->|"implements"| QI
    RQ -.->|"implements"| QI
    MS -.->|"implements"| SI
    PS -.->|"implements"| SI
    RQ --> REDIS
    PS --> PG
    CLIENT -->|"Execute stream"| WORKER
```

### Create request path

```mermaid
flowchart LR
    REQ["POST /v1/executions"] --> AUTH["RequireAuth"]
    AUTH --> DECODE["decode ExecuteRequest"]
    DECODE --> VAL["ValidateExecutionRequest"]
    VAL --> CREATE["ExecutionManager.CreateExecution"]
    CREATE --> STOREC["store.Create<br/>state=QUEUED"]
    CREATE --> LISTEN["register listener"]
    CREATE --> SUB["Scheduler.Submit"]
    SUB --> ENQ["queue.Enqueue"]
    ENQ --> OK["202 Accepted {id}"]
    ENQ -.->|"enqueue error"| FAIL["store.UpdateState(FAILED)<br/>manager.Finish"]
```

The request loop is intentionally thin. All durable work happens before the `202` response, so a browser that immediately opens the WebSocket can replay the full event timeline from the store.

### Scheduler and dispatch path

```mermaid
flowchart TB
    W["worker(owner)"] --> CLAIM["queue.Claim<br/>creates lease"]
    CLAIM -->|"ErrQueueEmpty"| WAIT["queue.Wait"]
    WAIT --> W
    CLAIM -->|"item"| BEGIN["manager.Begin"]
    BEGIN --> LOAD["store.GetByID"]
    LOAD -->|"terminal"| COMPLETE["queue.Complete<br/>manager.Finish"]
    LOAD -->|"active"| START["queue.MarkStarted<br/>store.UpdateState(RUNNING)"]
    START --> CANCEL{"state == CANCELLED?"}
    CANCEL -->|"yes"| COMPLETE
    CANCEL -->|"no"| EXEC["gRPC Execute"]
    EXEC -->|"start error"| FAIL["finishFailure"]
    EXEC --> EVENTS["stream.Recv loop"]
    EVENTS -->|"STARTED"| MARK["started = true"]
    MARK --> ROUTE
    EVENTS -->|"stdout / stderr"| ROUTE["manager.RouteEvent<br/>store.AppendEvent + Notify"]
    EVENTS -->|"FINISHED"| FIN["store.UpdateState(COMPLETED, result)"]
    FIN --> ROUTE
    ROUTE -->|"finished"| COMPLETE
    EVENTS -->|"EOF / stream error"| FAIL
    FAIL -->     RETRY{"not started and attempts remain?"}
    RETRY -->|"yes"| REQUEUE["store.UpdateState(QUEUED)<br/>queue.Requeue"]
    REQUEUE --> W
    RETRY -->|"no"| FAILL["store.UpdateState(FAILED)<br/>queue.Complete<br/>manager.Finish"]

    subgraph Background["background loops"]
        REAPER["reaper<br/>queue.ReapExpired"]
        SWEEPER["sweeper<br/>recoverQueued + recoverRunning"]
    end
```

- `Scheduler.execute` renews the lease while the gRPC stream is active. If renewal fails, it cancels the execution context and does not finalize the job; the reaper will decide the outcome.
- Terminal writes use a fresh timeout context (`finalContext`, 10s) rather than a context created before the job started. This is what makes long-running executions persist completion correctly.
- `sweeper` reconciles durable state with queue state at startup and periodically: queued records are re-enqueued, and running records missing from the processing set are failed.
- `ListByState` treats `limit <= 0` as "no limit" so recovery is not silently capped.

### WebSocket streaming

`Handler.StreamExecution` is deliberately store-driven rather than broker-driven:

1. Read the entire event timeline from `ExecutionStore.GetEvents`.
2. Send events after the client's cursor.
3. Re-read the execution state. If terminal, close.
4. Block on a per-connection wakeup channel, then repeat.

This gives cursor-based replay and multi-tab fan-out from the same durable timeline. `ExecutionManager` only wakes listeners; it is not the source of truth.

## 4. Runtime Architecture

The Rust worker is a gRPC server plus a synchronous execution pipeline. The gRPC layer maps protobuf to internal models, applies a concurrency semaphore, and bridges the synchronous engine into a streaming response.

```mermaid
flowchart TB
    subgraph Binary["workerd binary"]
        GRPC["gRPC ExecutionService<br/>health + semaphore"]
        WK["Worker<br/>execute_with_events"]
    end

    subgraph Engine["ExecutionEngine"]
        WSM["WorkspaceManager<br/>temp dir + source files"]
        REG["RuntimeRegistry"]
        PY["PythonRuntime<br/>prepare"]
        CPP["CppRuntime<br/>prepare + compile plan"]
        RUNNER["NativeProcessRunner"]
    end

    subgraph Sandbox["Linux sandbox"]
        CG["ExecutionCgroup<br/>memory.max · pids.max"]
        FORK["ForkBackend<br/>pipes · fork · namespaces"]
        ROOT["RootFilesystem<br/>pivot_root · read-only binds · tmpfs"]
        LIMIT["setrlimit + NO_NEW_PRIVS"]
        SEC["seccomp allowlist"]
        PROC["user process"]
    end

    EVENTS["EventPipeline<br/>stdout / stderr readers"]
    METRICS["cgroup metrics + TerminationReason"]

    GRPC --> WK
    WK --> Engine
    Engine --> WSM
    Engine --> REG
    REG --> PY
    REG --> CPP
    PY -->|"ExecutionPlan"| RUNNER
    CPP -->|"ExecutionPlan"| RUNNER
    RUNNER --> CG
    RUNNER --> FORK
    FORK --> ROOT
    ROOT --> LIMIT
    LIMIT --> SEC
    SEC --> PROC
    PROC <--> EVENTS
    RUNNER --> METRICS
    EVENTS -->|"ExecutionEvent"| GRPC
```

### Execution pipeline

```mermaid
flowchart LR
    REQ["ExecutionRequest"] --> WS["WorkspaceManager.create<br/>write source files"]
    WS --> PREP["LanguageRuntime.prepare"]
    PREP --> COMP{"compile step?"}
    COMP -->|"yes"| CP["NativeProcessRunner.run_with_events<br/>compile"]
    CP -->|"compile failure"| REPORT["ExecutionReport<br/>termination + metrics"]
    CP -->|"compile success"| RUN["NativeProcessRunner.run_with_events<br/>execute"]
    COMP -->|"no"| RUN
    RUN --> REPORT
```

- The workspace is ephemeral and per-execution.
- Python prepares an execute plan directly. C++ prepares a compile plan followed by an execute plan.
- Compilation and execution both go through the same sandboxed process runner. A compile failure is returned as the execution report and the execute step is skipped.
- Streaming and non-streaming paths share the pipeline; only event forwarding differs.

### Sandbox launch path

```mermaid
flowchart TB
    START["RuntimeCommand"] --> CGROUP["ExecutionCgroup.create<br/>memory.max + pids.max"]
    CGROUP --> PIPES["create stdin/stdout/stderr pipes<br/>+ parent/child handshake"]
    PIPES --> F1["fork #1"]
    F1 -->|"child"| ATTACH["cgroup.attach(0) + setpgid"]
    ATTACH --> USER["unshare(CLONE_NEWUSER)"]
    USER --> SIGNAL["signal parent + wait for uid/gid map"]
    SIGNAL --> ISOLATE["unshare(CLONE_NEWUTS | CLONE_NEWIPC | CLONE_NEWNET)<br/>set hostname · bring loopback up"]
    ISOLATE --> MOUNT["unshare(CLONE_NEWNS)<br/>make private"]
    MOUNT --> PID["unshare(CLONE_NEWPID) + fork #2"]
    PID -->|"grandchild becomes PID 1"| PDEATH["PR_SET_PDEATHSIG"]
    PDEATH --> INIT["InitProcess.run<br/>PID 1 reaper + PID 2 payload"]
    INIT --> ROOTFS["RootFilesystem.setup/enter<br/>read-only binds · tmpfs · /workspace<br/>pivot_root · /proc · /dev"]
    ROOTFS --> CAPS["drop capabilities + lock securebits"]
    CAPS --> LIMITS["setrlimit CPU/file/open<br/>PR_SET_NO_NEW_PRIVS"]
    LIMITS --> SEC["install seccomp profile<br/>(compile vs execute)"]
    SEC --> EXEC["execv interpreter or compiler"]
    F1 -->|"parent"| MAP["write uid_map + gid_map"]
    MAP --> WAIT["stream stdout/stderr<br/>waitpid · wall-clock timeout"]
    EXEC --> WAIT
    WAIT --> KILL["kill process group on timeout"]
    WAIT --> CLEAN["cgroup Drop: kill leftovers + rmdir"]
```

### Current isolation matrix

This matrix reflects what the current launch path actually enforces. It is intentionally narrower than some older documents in this repository.

| Layer | Status | Implementation |
| --- | --- | --- |
| User namespace | Implemented | `unshare(CLONE_NEWUSER)` with `uid_map`/`gid_map` written by the parent |
| Mount namespace | Implemented | `unshare(CLONE_NEWNS)`, mount propagation made private |
| PID namespace | Implemented | `unshare(CLONE_NEWPID)` + second fork; PID 1 reaper, PID 2 payload |
| Filesystem isolation | Implemented | `pivot_root`, read-only system binds, tmpfs `/tmp`, writable `/workspace` |
| Memory limit | Implemented | cgroups v2 `memory.max`; OOM classification from `memory.events` |
| Process limit | Implemented | cgroups v2 `pids.max` |
| CPU time limit | Implemented | `RLIMIT_CPU` via `setrlimit` (reported as `CpuLimit`); `cpu.max` helper exists but is not currently wired |
| File/open limits | Implemented | `RLIMIT_FSIZE`, `RLIMIT_NOFILE` |
| Wall-clock timeout | Implemented | Process runner kills the process group after the configured wall time |
| Syscall filtering | Implemented | seccomp profile split (compile vs execute) with kill-on-violation default; `clone` filtered to block namespace flags; `clone3` returns `ENOSYS`; dangerous syscalls (`mount`, `umount2`, `pivot_root`, `chroot`, `unshare`, `setns`, `memfd_create`) removed from execute profile |
| Privilege escalation guard | Implemented | `PR_SET_NO_NEW_PRIVS` |
| Orphan protection | Implemented | `PR_SET_PDEATHSIG` in the namespace init and payload |
| UTS namespace | Implemented | `unshare(CLONE_NEWUTS)`; sandbox hostname set to `sandbox` |
| IPC namespace | Implemented | `unshare(CLONE_NEWIPC)`; System V and POSIX IPC objects are namespace-scoped |
| Network namespace | Implemented | `unshare(CLONE_NEWNET)`; only loopback exists and is brought up. No worker, Docker, or external routes are inherited |
| Worker network containment | Implemented | The worker joins only a dedicated internal `worker` network. The API is the only peer; Postgres and Redis remain on `backend` |
| Capability reduction | Implemented | Bounding, permitted, effective, inheritable, and ambient sets zeroed; `SECBIT_NOROOT|SECBIT_NOROOT_LOCKED` set |
| Securebits lock | Implemented | `PR_SET_SECUREBITS` with `SECBIT_NOROOT|SECBIT_NOROOT_LOCKED` before `PR_SET_NO_NEW_PRIVS` |

The network namespace, capability reduction, and seccomp profile split are enforced by the launch path and covered by integration tests. The worker container still needs cgroup delegation; that is a separate Phase 3 hardening item.

## 5. Deployment Topology

```mermaid
flowchart LR
    subgraph Host["Docker host"]
        NGINX["nginx<br/>TLS · static files · /v1 proxy"]
        WEB["web build<br/>web/dist"]
        APID["api container<br/>:8080"]
        WORKD["worker container<br/>privileged · host cgroup"]
        PGD[("postgres")]
        REDISD[("redis")]
    end

    USER["Browser"] -->|"80 / 443"| NGINX
    NGINX --> WEB
    NGINX -->|"/v1 + WebSocket"| APID
    APID -->|"SQL"| PGD
    APID -->|"queue Lua"| REDISD
    APID -->|"gRPC :50051<br/>worker network"| WORKD
    WORKD -->|"host cgroup + namespaces"| HOSTOS["Linux kernel"]
```

- **Development Compose:** Vite serves the web app on `:5173`, the API is published on `:8080`, and the worker is internal on `:50051`. The API is the only container attached to both `backend` and `worker`; Postgres and Redis are not published.
- **Production Compose:** nginx is the only public entry point. The API has no host port and is reachable only through nginx. The worker joins only the internal `worker` network, so it cannot reach Postgres or Redis directly.
- Redis is optional in development: without `REDIS_ADDR`, the API uses the in-memory queue. Production should always set `REDIS_ADDR`.

## 6. Design Principles

- Separate orchestration from execution: the API never compiles or runs user code.
- Separate language logic from runtime mechanics: language runtimes produce an execution plan; the process runner and sandbox execute it.
- Durable state lives in the store; Redis only orders and leases work.
- Every execution gets a fresh workspace and a fresh sandbox.
- Retry only before the worker confirms `STARTED`; after that, failure is terminal.
- Keep the execution lifecycle language-agnostic.

## Further Reading

- [Execution flow](execution-flow.md) — step-by-step lifecycle and failure handling.
- [Configuration](configuration.md) — environment variables and queue tuning.
- [API](api.md) — REST and WebSocket contract.
- [Operations](operations.md) — deployment and recovery.
- [Complexity analysis](analysis/complexity.md) — generated high-complexity worklist.
- [Decision records](decisions/) — why the runtime and sandbox look like this.
