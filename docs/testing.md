# Testing Guide

This document describes the test strategy, how to run tests, and how to add new tests.

---

## Test Matrix

| Layer | Command | Root Required | What It Tests |
|-------|---------|---------------|---------------|
| **Rust unit** | `cargo test --lib` | No | Pure logic: framing, codec, models, workspace |
| **Rust protocol** | `cargo test --test frame --test protocol_json` | No | JSON framing, proto round-trips |
| **Rust sandbox** | `sudo -E cargo test` | **Yes** | Namespaces, cgroups, seccomp, pivot_root, process_runner |
| **Go unit** | `go test ./...` | No | Handlers, stores, manager, middleware |
| **Go integration** | `sudo -E go test ./tests -v` | **Yes** | Full HTTP → gRPC → worker → sandbox flow |
| **Web unit** | `npm test` | No | React hooks, components, auth context |
| **Web e2e** | `npm run test:e2e` | No (browser) | Playwright: login, IDE, execution, cancel |
| **Docker e2e** | `scripts/test-e2e-docker.sh` | No (container) | All above in privileged container |

---

## Running Tests Locally

### Rust (no root)
```bash
cd runtime
cargo test --lib
cargo test --test frame --test protocol_json
```

### Rust (sandbox tests — need root)
```bash
cd runtime
sudo -E env PATH="$PATH" cargo test
```
> The `.cargo/config.toml` sets `runner = "sudo -E"` so `cargo test` auto-elevates.

### Go (no root)
```bash
cd api
go test ./...
```

### Go (integration — need root)
```bash
cd api
sudo -E env PATH="$PATH" go test ./tests -v -count=1
```

### Web
```bash
cd web
npm test           # Vitest unit tests
npm run test:e2e   # Playwright (needs running stack)
```

### Full Stack (Docker — no host root)
```bash
./scripts/test-e2e-docker.sh
```
Builds `Dockerfile.e2e` (privileged, host cgroupns) and runs all Rust + Go tests inside.

---

## CI Gates (`.github/workflows/`)

| Workflow | Runs On | Checks |
|----------|---------|--------|
| `ci-rust.yml` | push/PR to main | `cargo fmt --check`, `cargo clippy -- -D warnings` |
| `ci-go.yml` | push/PR to main | `gofmt -l .`, `go vet ./...` |
| `ci-js.yml` | push/PR to main | `npm run lint` (eslint) |

**Note:** CI does **not** run `cargo test` or `go test` because sandbox tests need privileged runners (not available in GitHub Actions by default). The Docker e2e script is the canonical full test run.

---

## Test Categories

### Rust: `#[test]` vs `#[ignore]`

- **Default (`#[test]`)** — runs in CI, no root needed
- **`#[ignore]`** — sandbox tests requiring root; run with `cargo test -- --ignored` (or via `sudo -E cargo test`)

Example:
```rust
#[test]
fn workspace_creation_works() { ... }  // CI

#[ignore]
#[test]
fn sandbox_pivot_root_works() { ... }  // needs root
```

### Go: Build Tags

No build tags used currently; integration tests live in `api/tests/` and require root.

### Web: Vitest + Playwright

- **Vitest** (`src/**/*.test.tsx`) — component logic, hooks
- **Playwright** (`e2e/**/*.spec.ts`) — full browser flows

---

## Adding a Sandbox Test (Rust)

**Pattern:**
```rust
// runtime/tests/my_sandbox_test.rs
use runtime_worker::engine::ExecutionEngine;
use runtime_worker::model::{ExecutionRequest, Language, ResourceLimits, SourceFile};

#[ignore]  // requires root
#[test]
fn my_sandbox_feature() {
    let engine = ExecutionEngine::new();
    let request = ExecutionRequest {
        language: Language::Python,
        files: vec![SourceFile {
            path: "main.py".into(),
            contents: b"print('hello')".to_vec(),
        }],
        stdin: vec![],
        limits: ResourceLimits::default(),
    };
    let report = engine.execute(&request).unwrap();
    assert_eq!(report.termination, TerminationReason::ExitCode(0));
    assert!(String::from_utf8_lossy(&report.output.stdout).contains("hello"));
}
```

Run:
```bash
sudo -E cargo test my_sandbox_feature -- --nocapture
```

---

## Adding an Integration Test (Go)

**File:** `api/tests/integration_test.go`

```go
func TestRustExecution(t *testing.T) {
    // Requires running worker + API (docker-compose up)
    // Uses test helpers to signup, login, create execution, stream WS
}
```

Run:
```bash
sudo -E go test ./tests -v -run TestRustExecution
```

---

## Debugging Test Failures

### Rust: Capture Logs
```bash
RUST_LOG=debug sudo -E cargo test test_name -- --nocapture 2>&1 | head -100
```

### Go: Verbose Output
```bash
sudo -E go test ./tests -v -run TestName 2>&1
```

### Web: Headed Playwright
```bash
cd web
npx playwright test --headed
```

---

## Common Pitfalls

| Issue | Cause | Fix |
|-------|-------|-----|
| `sudo: a terminal is required` | No TTY for sudo | Use `sudo -E` with `env PATH="$PATH"` or run in Docker |
| `cgroup: EACCES` | Worker not privileged | Run in `docker-compose` or `test-e2e-docker.sh` |
| `mount proc failed` | WSL2 / missing CAP_SYS_ADMIN | Use Docker e2e or native Linux |
| `go test` hangs | Worker not running | `docker-compose up -d worker api postgres` |
| `npm run test:e2e` fails | Web server not running | `docker-compose up -d web` or `npm run dev` |

---

## Coverage

| Tool | Command |
|------|---------|
| Rust (llvm-cov) | `cargo install cargo-llvm-cov && cargo llvm-cov --html` |
| Go | `go test -coverprofile=coverage.out ./... && go tool cover -html=coverage.out` |
| Web | `npm run coverage` (if configured in `vitest.config.ts`) |

---

## Quick Reference

```bash
# All fast tests (no root)
cd runtime && cargo test --lib --test frame --test protocol_json
cd api && go test ./...
cd web && npm test

# All sandbox tests (root)
sudo -E cargo test -p runtime-worker
sudo -E go test ./tests -v

# Everything in Docker (recommended for CI-like runs)
./scripts/test-e2e-docker.sh
```
