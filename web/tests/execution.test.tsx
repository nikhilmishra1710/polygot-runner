// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useExecution } from "../src/hooks/useExecution";
import { EventType } from "../src/types/execution";
import { SUPPORTED_LANGUAGES } from "../src/types/language";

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
  },
}));

vi.stubGlobal("WebSocket", MockWebSocket);

import api from "../src/api/axios";
const mockPost = vi.mocked(api.post) as ReturnType<typeof vi.fn>;

describe("useExecution Hook Flow", () => {
  const pythonLang = SUPPORTED_LANGUAGES.find((l) => l.id === "python")!;

  beforeEach(() => {
    vi.clearAllMocks();
    mockPost.mockReset();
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
      result.current.run(testCode, pythonLang);
    });

    expect(mockPost).toHaveBeenCalledWith("/executions", {
      language: "python",
      files: [{ path: "main.py", contents: btoa(testCode) }],
    });

    expect(result.current.status).toBe("RUNNING");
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

    expect(result.current.stdout).toBe("Integration Test\n");

    act(() => {
      mockWsInstance!.onmessage!({
        data: JSON.stringify({ type: EventType.FINISHED }),
      });
      mockWsInstance!.onclose!();
    });

    expect(result.current.status).toBe("COMPLETED");
  });

  it("handles cancellation", async () => {
    mockPost
      .mockResolvedValueOnce({ data: { id: "job-cancel-123" } })
      .mockResolvedValueOnce({ status: 204 });

    const { result } = renderHook(() => useExecution());

    await act(async () => {
      result.current.run("while True: pass", pythonLang);
    });

    await act(async () => {
      await result.current.cancel();
    });

    const calls = mockPost.mock.calls;
    expect(calls[calls.length - 1][0]).toBe("/executions/job-cancel-123/cancel");
    expect(result.current.status).toBe("CANCELLED");
    expect(mockWsInstance!.close).toHaveBeenCalled();
  });

  it("handles API/WebSocket failures", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockPost.mockResolvedValueOnce({
      data: { id: "job-fail-123" },
    });

    const { result } = renderHook(() => useExecution());

    await act(async () => {
      result.current.run("print('fail')", pythonLang);
    });

    act(() => {
      mockWsInstance!.onerror!(new Error("Connection refused"));
    });

    expect(result.current.status).toBe("FAILED");
    errorSpy.mockRestore();
  });

  it("successfully streams stdout and stderr separately", async () => {
    mockPost.mockResolvedValueOnce({
      data: { id: "job-123" },
    });

    const { result } = renderHook(() => useExecution());

    await act(async () => {
      result.current.run("test code", pythonLang);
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