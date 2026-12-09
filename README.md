# Polyglot Execution Platform

A polyglot code execution platform built from first principles using Linux primitives.

The project executes untrusted code securely across multiple programming languages while exploring the technologies that power modern online IDEs and code execution services.

Unlike platforms that rely solely on Docker, the execution runtime is built directly on Linux namespaces, cgroups v2, seccomp, mount isolation, and process management.

---

## Vision

Build a secure, scalable execution platform capable of running code written in multiple languages inside isolated environments.

Supported languages:

* Python (implemented)
* C++ (implemented)
* Rust (planned)
* Go (planned)
* Java (planned)
* JavaScript (planned)

Long-term goals include:

* Secure sandboxing
* Resource isolation
* Job queues
* Streaming logs
* Web IDE
* REST API
* SDKs
* Horizontal worker scaling

---

## High-Level Architecture

```mermaid
flowchart LR
    BROWSER["React Web IDE<br/>Monaco · history · live output"]

    subgraph API["Go API gateway · control plane"]
        HTTP["HTTP + WebSocket<br/>auth · executions · streaming"]
        ORCH["Scheduler + broker<br/>leases · retries · fan-out"]
        STORE["ExecutionStore<br/>durable state + events"]
        QUEUE["ExecutionQueue<br/>FIFO + leases"]
    end

    PG[("PostgreSQL")]
    REDIS[("Redis")]

    subgraph RUNTIME["Rust worker · data plane"]
        GRPC["gRPC workerd<br/>:50051"]
        ENGINE["Execution engine<br/>workspace · language plan"]
        SANDBOX["Linux sandbox<br/>namespaces · cgroups v2 · seccomp"]
    end

    BROWSER -->|"REST + WebSocket"| HTTP
    HTTP --> ORCH
    ORCH --> STORE
    ORCH --> QUEUE
    STORE <--> PG
    QUEUE <--> REDIS
    ORCH -->|"gRPC Execute stream"| GRPC
    GRPC --> ENGINE
    ENGINE --> SANDBOX
```

PostgreSQL is the source of truth for execution state and events. Redis only
provides queue ordering, delayed retries, and leases. The API never executes
user code; the Rust worker owns the execution lifecycle.

For the full system, backend, runtime, and sandbox diagrams, see
[`docs/architecture.md`](docs/architecture.md).

---

## Repository Structure

```
api/            Go API gateway (HTTP + WebSocket + gRPC client)
runtime/        Rust execution engine + sandbox worker (workerd)
web/            React + TypeScript web IDE (Monaco editor)
proto/          Shared gRPC contract (execution.proto)
deployment/     Docker & Docker Compose manifests
docs/           Design documents, ADRs, roadmap
scripts/        Development and e2e test scripts
```

---

## Development Status

Current Phase:

> Phase 7 — Redis-backed FIFO execution queue (implemented in code; priority deferred)

Completed:

* Repository structure, Rust worker crate, library + CLI layout, CI, module boundaries
* Execution engine, workspace management, process runner
* Language runtimes for Python and C++
* Linux sandbox: user/mount/PID/UTS/IPC/network namespaces, loopback-only sandbox networking, cgroups v2, seccomp, pivot_root
* Go API gateway: signup/login/verify, execution create/get/stream/cancel, Postgres + in-memory stores
* React web IDE: Monaco editor, language rail, live output panel, auth gating
* Redis-backed FIFO execution queue with leases, retries, recovery, queued
  cancellation, and queue-aware WebSocket streaming

Upcoming:

* Priority scheduling and distributed capacity-aware dispatch (next queue work)
* Distributed workers, registration and load balancing (Phase 8)
* Log persistence and archival (Phase 9)
* Production metrics, health checks, caching (Phase 10)

See `docs/roadmap.md` for the full phase breakdown and remaining work.

---

## Guiding Principles

* Linux-first design
* Library-first architecture
* Small, reviewable iterations
* Security by design
* Language-agnostic execution pipeline
* Minimal dependencies

---

## Building

Runtime worker (Rust):

```bash
cd runtime
cargo build
cargo test
cargo clippy -- -D warnings
cargo fmt --check
```

API gateway (Go):

```bash
cd api
go build ./...
go test ./...
```

Web IDE (TypeScript/React):

```bash
cd web
npm install
npm run build
npm test
```

Full stack (Docker):

```bash
docker-compose up
```

---

## Roadmap

The roadmap for each implementation phase is available in:

```
docs/roadmap.md
```

Architecture decisions are documented in:

```
docs/architecture.md
docs/decisions/
```