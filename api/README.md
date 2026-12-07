# Runtime Platform API

Go API service for executing code in sandboxed environments.

## Structure

```
api/
├── go.mod
├── cmd/
│   └── server/
│       └── main.go
├── internal/
│   ├── api/
│   │   ├── server.go
│   │   └── handlers.go
│   └── worker/
│       └── client.go
└── README.md
```

## Building and Running

```bash
# Build the server
go build -o server ./cmd/server

# Run the server
./server
```

## Running tests

```bash
go test -c ./tests -o tmp/integration.test
sudo ./tmp/integration.test
```

Add optional -test.v for verbose test output

The API will be available at http://localhost:8080

## API Endpoints

### POST /v1/executions

Execute code in a sandboxed environment.

**Request:**

```json
{
  "language": "python",
  "files": [
    {
      "path": "main.py",
      "contents": "cHJpbnQoJ0hlbGxvJyk="
    }
  ],
  "stdin": "QWRhCg=="
}
```

File contents and stdin are base64-encoded UTF-8 bytes. Stdin is optional and limited to 1 MiB. It is written before the process starts; the process receives EOF after the input is consumed.

**Response:**

```json
{
  "id": "execution-123",
  "status": "success",
  "stdout": "Hello\n",
  "stderr": "",
  "exit_code": 0
}
```
