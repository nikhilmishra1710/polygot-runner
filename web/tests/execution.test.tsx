// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useExecution } from "../src/hooks/useExecution";
import { EventType } from "../src/types/execution";
import { SUPPORTED_LANGUAGES } from "../src/types/language";
import { encodeBase64Utf8 } from "../src/lib/base64";

let mockWsInstance: {
  onmessage: ((event: { data: string }) => void) | null;
  onclose: (() => void) | null;
  onerror: ((error: Error) => void) | null;
  close: ReturnType<typeof vi.fn>;
  url: string;
} | null = null;

class MockWebSocket {
  constructor(url: string) {
    mockWsInstance = {
      onmessage: null,
      onclose: null,
      onerror: null,
      close: vi.fn(),
      url,
    };
  }
}

// Define property setters to keep mockWsInstance in sync
Object.defineProperty(MockWebSocket.prototype, "onmessage", {
  set(fn: ((event: { data: string }) => void) | null) {
    if (mockWsInstance) mockWsInstance.onmessage = fn;
  },
  get() {
    return mockWsInstance?.onmessage ?? null;
  },
});
Object.defineProperty(MockWebSocket.prototype, "onclose", {
  set(fn: (() => void) | null) {
    if (mockWsInstance) mockWsInstance.onclose = fn;
  },
  get() {
    return mockWsInstance?.onclose ?? null;
  },
});
Object.defineProperty(MockWebSocket.prototype, "onerror", {
  set(fn: ((error: Error) => void) | null) {
    if (mockWsInstance) mockWsInstance.onerror = fn;
  },
  get() {
    return mockWsInstance?.onerror ?? null;
  },
});
Object.defineProperty(MockWebSocket.prototype, "close", {
  get() {
    return mockWsInstance?.close ?? (() => {});
  },
});

vi.mock("../src/api/axios", () => ({
  default: {
    post: vi.fn(),
    get: vi.fn(),
  },
}));

vi.stubGlobal("WebSocket", MockWebSocket);

import api from "../src/api/axios";
const mockPost = vi.mocked(api.post) as ReturnType<typeof vi.fn>;
const mockGet = vi.mocked(api.get) as ReturnType<typeof vi.fn>;

describe("useExecution Hook Flow", () => {
  const pythonLang = SUPPORTED_LANGUAGES.find((l) => l.id === "python")!;
  const pythonFiles = (code: string) => [
    { path: pythonLang.fileName, contents: code },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockPost.mockReset();
    mockGet.mockReset();
    mockWsInstance = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("successfully executes code and streams stdout to the state", async () => {
    mockPost.mockResolvedValueOnce({
      data: { id: "job-123" },
    });

    const { result } = renderHook(() => useExecution());
    const testCode = 'print("Integration Test")';

    await act(async () => {
      result.current.run(pythonFiles(testCode), pythonLang);
    });

    expect(mockPost).toHaveBeenCalledWith("/executions", {
      language: "python",
      files: [{ path: "main.py", contents: btoa(testCode) }],
    });

    expect(result.current.status).toBe("QUEUED");
    expect(mockWsInstance!.url).toBe(
      "ws://localhost:8080/v1/executions/job-123/stream",
    );

    act(() => {
      mockWsInstance!.onmessage!({
        data: JSON.stringify({ type: EventType.STARTED }),
      });
      mockWsInstance!.onmessage!({
        data: JSON.stringify({
          type: EventType.STDOUT,
          data: btoa("Integration Test\n"),
        }),
      });
    });

    expect(result.current.status).toBe("RUNNING");
    expect(result.current.stdout).toBe("Integration Test\n");

    act(() => {
      mockWsInstance!.onmessage!({
        data: JSON.stringify({ type: EventType.FINISHED }),
      });
      mockWsInstance!.onclose!();
    });

    expect(result.current.status).toBe("COMPLETED");
  });

  it("sends stdin and decodes UTF-8 output", async () => {
    mockPost.mockResolvedValueOnce({
      data: { id: "job-stdin-123" },
    });

    const { result } = renderHook(() => useExecution());
    const testCode = 'print(input("Name: "))';
    const stdin = "héllo 世界\n";

    await act(async () => {
      result.current.run(pythonFiles(testCode), pythonLang, undefined, stdin);
    });

    expect(mockPost).toHaveBeenCalledWith("/executions", {
      language: "python",
      files: [
        { path: "main.py", contents: encodeBase64Utf8(testCode) },
      ],
      stdin: encodeBase64Utf8(stdin),
    });

    const output = "héllo 世界\n";
    const outputBytes = new TextEncoder().encode(output);
    const firstChunk = btoa(
      String.fromCharCode(...outputBytes.slice(0, 2)),
    );
    const secondChunk = btoa(
      String.fromCharCode(...outputBytes.slice(2)),
    );

    act(() => {
      mockWsInstance!.onmessage!({
        data: JSON.stringify({
          type: EventType.STDOUT,
          data: firstChunk,
        }),
      });
      mockWsInstance!.onmessage!({
        data: JSON.stringify({
          type: EventType.STDOUT,
          data: secondChunk,
        }),
      });
    });

    expect(result.current.stdout).toBe(output);
  });

  it("handles cancellation", async () => {
    mockPost
      .mockResolvedValueOnce({ data: { id: "job-cancel-123" } })
      .mockResolvedValueOnce({ status: 204 });

    const { result } = renderHook(() => useExecution());

    await act(async () => {
      result.current.run(pythonFiles("while True: pass"), pythonLang);
    });

    await act(async () => {
      await result.current.cancel();
    });

    const calls = mockPost.mock.calls;
    expect(calls[calls.length - 1][0]).toBe("/executions/job-cancel-123/cancel");
    expect(result.current.status).toBe("CANCELLED");
    expect(mockWsInstance!.close).toHaveBeenCalled();

    act(() => {
      mockWsInstance!.onmessage!({
        data: JSON.stringify({ type: EventType.FINISHED }),
      });
    });

    expect(result.current.status).toBe("CANCELLED");
  });

  it("handles API/WebSocket failures", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockPost.mockResolvedValueOnce({
      data: { id: "job-fail-123" },
    });

    const { result } = renderHook(() => useExecution());

    await act(async () => {
      result.current.run(pythonFiles("print('fail')"), pythonLang);
    });

    act(() => {
      mockWsInstance!.onerror!(new Error("Connection refused"));
    });

    expect(result.current.status).toBe("FAILED");
    errorSpy.mockRestore();
  });

  it("ignores a late WebSocket error after completion", async () => {
    mockPost.mockResolvedValueOnce({
      data: { id: "job-late-error-123" },
    });

    const { result } = renderHook(() => useExecution());

    await act(async () => {
      result.current.run(pythonFiles("print('done')"), pythonLang);
    });

    act(() => {
      mockWsInstance!.onmessage!({
        data: JSON.stringify({ type: EventType.FINISHED }),
      });
      mockWsInstance!.onerror!(new Error("late socket error"));
    });

    expect(result.current.status).toBe("COMPLETED");
    await vi.waitFor(() => {
      expect(mockGet).toHaveBeenCalledWith("/executions/job-late-error-123");
    });
  });

  it("hydrates missing output from the completed execution detail", async () => {
    mockPost.mockResolvedValueOnce({
      data: { id: "job-hydrate-123" },
    });
    mockGet.mockResolvedValueOnce({
      data: {
        id: "job-hydrate-123",
        state: "COMPLETED",
        result: {
          exit_code: 0,
          stdout: encodeBase64Utf8("Hello from detail\n"),
          stderr: "",
          duration_ms: 10,
          memory_bytes: 1024,
          timed_out: false,
        },
      },
    });

    const { result } = renderHook(() => useExecution());

    await act(async () => {
      result.current.run(pythonFiles("print('hello')"), pythonLang);
    });

    act(() => {
      mockWsInstance!.onmessage!({
        data: JSON.stringify({ type: EventType.FINISHED }),
      });
    });

    await vi.waitFor(() => {
      expect(result.current.stdout).toBe("Hello from detail\n");
    });
    expect(result.current.status).toBe("COMPLETED");
  });

  it("reconciles terminal state when the stream closes without FINISHED", async () => {
    mockPost.mockResolvedValueOnce({
      data: { id: "job-close-123" },
    });
    mockGet.mockResolvedValueOnce({
      data: { id: "job-close-123", state: "COMPLETED" },
    });

    const { result } = renderHook(() => useExecution());

    await act(async () => {
      result.current.run(pythonFiles("print('done')"), pythonLang);
    });

    await act(async () => {
      mockWsInstance!.onclose!();
    });

    await vi.waitFor(() => {
      expect(result.current.status).toBe("COMPLETED");
    });
    expect(mockGet).toHaveBeenCalledWith("/executions/job-close-123");
  });

  it("sends every project file", async () => {
    mockPost.mockResolvedValueOnce({
      data: { id: "job-multi-123" },
    });

    const { result } = renderHook(() => useExecution());
    const files = [
      { path: "main.py", contents: "from helper import value" },
      { path: "helper.py", contents: "value = 42" },
    ];

    await act(async () => {
      result.current.run(files, pythonLang);
    });

    expect(mockPost).toHaveBeenCalledWith("/executions", {
      language: "python",
      files: files.map((file) => ({
        path: file.path,
        contents: encodeBase64Utf8(file.contents),
      })),
    });
  });

  it("successfully streams stdout and stderr separately", async () => {
    mockPost.mockResolvedValueOnce({
      data: { id: "job-123" },
    });

    const { result } = renderHook(() => useExecution());

    await act(async () => {
      result.current.run(pythonFiles("test code"), pythonLang);
    });

    act(() => {
      mockWsInstance!.onmessage!({
        data: JSON.stringify({ type: EventType.STARTED }),
      });

      mockWsInstance!.onmessage!({
        data: JSON.stringify({
          type: EventType.STDOUT,
          data: btoa("Hello\nWorld\n"),
        }),
      });

      mockWsInstance!.onmessage!({
        data: JSON.stringify({
          type: EventType.STDERR,
          data: btoa("warning: test"),
        }),
      });

      mockWsInstance!.onmessage!({
        data: JSON.stringify({ type: EventType.FINISHED }),
      });
      mockWsInstance!.onclose!();
    });

    expect(result.current.stdout).toBe("Hello\nWorld\n");
    expect(result.current.stderr).toBe("warning: test");
    expect(result.current.status).toBe("COMPLETED");
  });
});