# Complexity Analysis

This is a separate analysis artifact, not part of the main architecture narrative. It lists production functions whose cyclomatic complexity is at or above the review thresholds used for this repository:

| Tier | Threshold | Why |
| --- | --- | --- |
| Go API | 10 | Control-plane code should stay small and testable; orchestration branches are easy to hide bugs in |
| Rust runtime | 10 | Sandbox and process-management code is security-sensitive; high branching raises review cost |

Generated with [Trailmark](https://github.com/trailofbits/trailmark) 0.10.0. Test helpers and nodes below the thresholds are intentionally omitted so the diagrams read as a worklist, not a full inventory.

## Reproduce

```bash
# Go API (production functions only after filtering tests)
uv run trailmark diagram -t api -l go -T complexity --threshold 10

# Rust runtime
uv run trailmark diagram -t runtime -l rust -T complexity --threshold 10
```

## Go API

```mermaid
flowchart TB
    main["cmd/server/main · main<br/>CC=26"]:::high
    exec["internal/api · Scheduler.execute<br/>CC=23"]:::high
    validate["internal/api · ValidateExecutionRequestWithPolicy<br/>CC=19"]:::high
    limits["internal/api · validateLimits<br/>CC=14"]:::high
    view["internal/api · newExecutionResultView<br/>CC=12"]:::high
    stream["internal/api · Handler.StreamExecution<br/>CC=11"]:::high
    auth["internal/api · RequireAuth<br/>CC=10"]:::medium
    worker["internal/api · Scheduler.worker<br/>CC=10"]:::medium

    validate --> limits

    classDef medium fill:#fff3cd,stroke:#e6a817,color:#7a5d00
    classDef high fill:#f8d7da,stroke:#dc3545,color:#842029
```

Notes:

- `main` is expected to be branchy: it wires environment variables, stores, queues, the scheduler, gRPC, and shutdown paths.
- `Scheduler.execute` is the main review hotspot. It combines lease renewal, terminal-state checks, stream consumption, completion, retry, and lease-loss handling. Changes here should be covered by scheduler tests.
- Validation complexity is concentrated in policy checks (`ValidateExecutionRequestWithPolicy`) and per-limit checks (`validateLimits`). Keep limits additive so each new limit is a small, testable branch.
- `StreamExecution` carries replay, terminal checks, and browser disconnect handling. The broker-closed branch is intentional: a closed wakeup channel means cleanup already ran, so the handler must not busy-spin.

## Rust Runtime

```mermaid
flowchart TB
    rwe["runtime/process_runner · NativeProcessRunner.run_with_events<br/>CC=35"]:::high
    launch["runtime/fork_backend · ForkBackend.launch<br/>CC=23"]:::high
    run["runtime/process_runner · NativeProcessRunner.run<br/>CC=19"]:::high
    init["runtime/init_process · InitProcess.run<br/>CC=14"]:::high
    conn["worker/server · WorkerServer.handle_connection<br/>CC=12"]:::high

    classDef high fill:#f8d7da,stroke:#dc3545,color:#842029
```

Notes:

- `run_with_events` is the largest function in the runtime. It owns cgroup setup, process launch, stream readers, wall-clock timeout, kill escalation, drain, metrics, and termination classification. Future work should extract those responsibilities into smaller helpers rather than adding more branches.
- `ForkBackend.launch` owns the fork/namespace coordination protocol (user namespace handshake, mount namespace, PID namespace, second fork, parent mapping). It is inherently branchy; changes need an integration test under a real Linux host.
- `InitProcess.run` and `WorkerServer.handle_connection` are secondary candidates. Treat high complexity as a review signal, not a mandate to refactor: correctness and auditability matter more than a number.
