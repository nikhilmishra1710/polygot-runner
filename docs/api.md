# API Reference

This document describes the REST, WebSocket, and gRPC interfaces exposed by the Go API gateway.

## Base URL

```
http://localhost:8080/v1
```

All endpoints require authentication via a session cookie (`session_token`) except `/signup` and `/login`.

---

## Authentication

### `POST /v1/signup`

Create a new user account.

**Request:**
```json
{
  "username": "alice",
  "password": "secret123"
}
```

**Responses:**
- `200` — `{"status": "success"}`
- `400` — `{"error": "Bad Request"}` (malformed JSON)
- `409` — `{"error": "user already Exists"}`
- `500` — `{"error": "Internal Server Error"}`

**cURL:**
```bash
curl -X POST http://localhost:8080/v1/signup \
  -H "Content-Type: application/json" \
  -d '{"username":"alice","password":"secret123"}' \
  -c cookies.txt
```

---

### `POST /v1/login`

Authenticate and receive a session cookie.

**Request:**
```json
{
  "username": "alice",
  "password": "secret123"
}
```

**Responses:**
- `200` — `{"status": "success"}` + `Set-Cookie: session_token=...; HttpOnly; Path=/; Max-Age=86400; SameSite=Lax`
- `400` — `{"error": "Bad Request"}`
- `401` — `{"error": "invalid username or password"}`
- `404` — `{"error": "user not found"}`
- `500` — `{"error": "Internal Server Error"}`

**cURL:**
```bash
curl -X POST http://localhost:8080/v1/login \
  -H "Content-Type: application/json" \
  -d '{"username":"alice","password":"secret123"}' \
  -c cookies.txt
```

---

### `GET /v1/verify`

Verify the current session (used by the Web IDE on load).

**Responses:**
- `200` — `{"id": "user-uuid", "username": "alice"}`
- `401` — `{"error": "Unauthorized"}` (missing/invalid cookie)

---

## Execution Lifecycle

All execution endpoints require a valid session cookie.

### `POST /v1/executions`

Submit code for execution.

**Request:**
```json
{
  "language": "python",
  "files": [
    { "path": "main.py", "contents": "cHJpbnQoJ2hlbGxvJw==" }
  ],
  "stdin": ""
}
```

- `language`: `"python"` or `"cpp"`
- `files`: array of `{path, contents}` where `contents` is **base64-encoded**
- `stdin`: base64-encoded stdin (optional)
- Python projects must include `main.py`; C++ projects must include `main.cpp`.
- Limits: 1–32 files, 256 KiB per file, 1 MiB total source, and 1 MiB stdin.
- C++ compiles every `.cpp` file in the request, so headers and multiple translation units are supported.

**Responses:**
- `202` — `{"id": "job-uuid"}` (job accepted and queued; it may wait behind other jobs)
- `400` — `{"error": "Invalid request JSON: ..."}`
- `401` — `{"error": "Unauthorized"}`
- `500` — `{"error": "Failed to enqueue execution"}`

**cURL:**
```bash
curl -X POST http://localhost:8080/v1/executions \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{"language":"python","files":[{"path":"main.py","contents":"cHJpbnQoJ2hlbGxvJw=="}]}'
```

---

### `GET /v1/executions`

List all executions for the authenticated user.

**Responses:**
- `200` — `{"exec": [ {id, state, created_at, result}, ... ]}`
- `401` — `{"error": "Unauthorized"}`

---

### `GET /v1/executions/{id}`

Get execution details and final result.

**Responses:**
- `200` — `{ "id": "...", "state": "COMPLETED", "created_at": "...", "result": { ... } }`
- `401` — `{"error": "Unauthorized"}`
- `404` — `{"error": "Execution not found"}`

---

### `POST /v1/executions/{id}/cancel`

Cancel a queued or running execution. Queued jobs are removed from the queue;
running jobs are cancelled through their worker context.

**Responses:**
- `204` — No content (cancelled)
- `401` — `{"error": "Unauthorized"}`
- `403` — `{"error": "Forbidden"}` (not your job)
- `404` — `{"error": "Not found"}`

**cURL:**
```bash
curl -X POST http://localhost:8080/v1/executions/<job-id>/cancel \
  -b cookies.txt
```

---

## WebSocket Streaming

### `GET /v1/executions/{id}/stream`

Upgrade to WebSocket for real-time output.

**Protocol:**
- Client connects; server immediately replays all events from cursor `0`
- Server then blocks until new events arrive (fan-out to multiple tabs)
- Each message is a JSON object matching `ExecutionEvent` (see below)
- The connection stays open while the job is `QUEUED` or `RUNNING`
- Connection closes when the job reaches a terminal state (`COMPLETED`, `FAILED`, `CANCELLED`)

### Queue states

Executions are created as `QUEUED`, move to `RUNNING` when a scheduler worker
claims them, and finish as `COMPLETED`, `FAILED`, or `CANCELLED`. Retries only
happen before a worker emits `STARTED`; once execution has started, worker or
stream failures are terminal.

**Message Format:**
```json
{
  "type": 0
}
```

```json
{
  "type": 1,
  "data": "aGVsbG8K"
}
```

```json
{
  "type": 2,
  "data": "ZXJyb3IK"
}
```

```json
{
  "type": 3,
  "final_result": {
    "id": "job-uuid",
    "report": {
      "output": { "stdout": "...", "stderr": "..." },
      "termination": { "exit_code": 0 },
      "metrics": { "wall_time": "...", "cpu_time": "...", "max_rss_bytes": 12345, "peak_pids": 3 }
    }
  }
}
```

**Event Types:**
| Type | Value | Description |
|------|-------|-------------|
| STARTED | 0 | Job started |
| STDOUT | 1 | Stdout chunk (base64) |
| STDERR | 2 | Stderr chunk (base64) |
| FINISHED | 3 | Job finished with final result |

**JavaScript Example:**
```javascript
const ws = new WebSocket('ws://localhost:8080/v1/executions/<job-id>/stream');
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.type === 1) {
    console.log(atob(msg.data));
  } else if (msg.type === 3) {
    console.log('Exit code:', msg.final_result.report.termination.exit_code);
  }
};
```

---

## gRPC Contract (Internal)

The Go API communicates with the Rust worker via gRPC defined in `proto/execution.proto`.

### Service

```protobuf
service ExecutionService {
  rpc Execute(ExecuteRequest) returns (stream ExecutionEvent);
}
```

### Messages

**ExecuteRequest**
```protobuf
message ExecuteRequest {
  string language = 1;
  repeated SourceFile files = 2;
  bytes stdin = 3;
}
```

**SourceFile**
```protobuf
message SourceFile {
  string path = 1;
  bytes contents = 2;
}
```

**ExecutionEvent** (streamed from worker -> API)
```protobuf
message ExecutionEvent {
  enum EventType {
    STARTED = 0;
    STDOUT = 1;
    STDERR = 2;
    FINISHED = 3;
  }
  EventType type = 1;
  bytes data = 2;
  JobResult final_result = 3;
}
```

**JobResult**
```protobuf
message JobResult {
  string id = 1;
  ExecutionReport report = 2;
}
```

**ExecutionReport**
```protobuf
message ExecutionReport {
  Output output = 1;
  TerminationReason termination = 2;
  ExecutionMetrics metrics = 3;
}
```

**TerminationReason** (oneof)
```protobuf
message TerminationReason {
  oneof reason {
    int32 exit_code = 1;
    int32 signal = 2;
    bool wall_timeout = 3;
    bool cpu_limit = 4;
    bool memory_limit = 5;
    bool oom_killed = 6;
    bool seccomp_violation = 7;
  }
}
```

**ExecutionMetrics**
```protobuf
message ExecutionMetrics {
  google.protobuf.Duration wall_time = 1;
  google.protobuf.Duration cpu_time = 2;
  uint64 max_rss_bytes = 3;
  uint64 peak_pids = 4;
}
```

---

## Error Codes

| Code | When |
|------|------|
| 400 | Malformed JSON, missing required fields |
| 401 | Missing/invalid/expired session cookie |
| 403 | User tried to access another user's execution |
| 404 | Execution not found |
| 409 | Username already exists (signup) |
| 500 | Internal server error (DB, gRPC, crypto) |

---

## Regenerating gRPC Code

After modifying `proto/execution.proto`:

```bash
./scripts/gen-proto.sh
```

This regenerates:
- Go: `api/gen/execution/v1/*.pb.go`
- Rust: `runtime/src/protocol/*.rs` (via `build.rs` + `tonic-build`)
