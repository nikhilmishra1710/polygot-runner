# Development

## Prerequisites

* Rust (stable) + Cargo
* Go (for the `api/` service)
* Node.js + npm (for the `web/` IDE)
* python3 and g++ in PATH (the Rust ToolchainRegistry discovers them)
* Linux or WSL2

Note: The current implementation uses Linux namespaces, cgroups v2, and seccomp, so a Linux kernel with these features is required. Cgroup writes and namespace operations need real root.

---

## Layout

* `runtime/` — Rust sandbox + workerd (binary `workerd`, gRPC server on `:50051`)
* `api/` — Go API gateway (HTTP + WebSocket, gRPC client to workerd)
* `web/` — React + TypeScript web IDE (Vite, Monaco)
* `proto/execution.proto` — public API contract. Regenerate Go stubs with `scripts/gen-proto.sh`.
* `api/tests/` — end-to-end integration tests (gRPC client → Go API → gRPC → workerd → sandbox)

## API wire protocol (internal)

Go API → workerd over gRPC (tonic/protobuf), defined in `proto/execution.proto`.
The legacy Unix socket JSON framing still exists in `runtime/src/protocol/` and is
pinned by `runtime/tests/protocol_json.rs`.

## Environment variables (Go API)

* `WORKER_ADDR` — worker gRPC address (default `127.0.0.1:50051`)
* `API_ADDR` — API listen address (default `0.0.0.0:8080`)
* `DATABASE_URL` — Postgres DSN; if unset, the API uses in-memory stores

---

## Build

```
cd runtime && cargo build
cd api && go build ./...
cd web && npm install && npm run build
```

---

## Tests

Root-free tests:

```
cd runtime && cargo test --test frame --test protocol_json
cd api && go test ./...
cd web && npm test
```

Sandbox tests (workerd + full execution) require real root — namespaces do not
suffice because cgroup writes need it. Run locally with sudo:

```
sudo -E env PATH="$PATH" bash -c 'cd api && go test ./tests -v -count=1'
cd runtime && sudo -E env PATH="$PATH" cargo test
```

Or run everything in a privileged Docker container (no host root needed):

```
scripts/test-e2e-docker.sh
```

(requires Docker Desktop with WSL integration enabled, or native Docker on Linux).

Web end-to-end tests (Playwright):

```
cd web && npm run test:e2e
```

---

## Formatting / Linting

```
cd runtime && cargo fmt && cargo fmt --check && cargo clippy -- -D warnings
cd api && gofmt -l . && go vet ./...
cd web && eslint .
```

---

## Running the full stack

```
docker-compose up
```

This brings up Postgres, the worker (privileged, host cgroup mount, port 50051),
the API (8080), and the web IDE (5173). The worker container requires
`privileged: true` and `/sys/fs/cgroup` rw because cgroup writes and namespace
operations need real root.

---

## Development Workflow

Each phase should end with:

* Working code
* Passing tests
* Clean formatting
* No Clippy / vet / eslint warnings
* Updated documentation

Large refactors should be avoided. Functionality should evolve incrementally.

## Current Status

Phases 0–5 (engine, namespaces, resource isolation, filesystem isolation,
security hardening) are complete. Phase 6 (Go API, auth, Postgres persistence,
WebSocket streaming) is implemented in code, along with the React web IDE.

See the [roadmap](./roadmap.md) for upcoming phases and remaining work.