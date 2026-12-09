// src/hooks/useExecution.ts
import { useState, useRef } from "react";
import {
  createExecution,
  cancelExecution,
  connectExecutionStream,
  getExecution,
} from "../api/execution";
import {
  type ExecutionState,
  type BackendExecutionState,
  EventType,
} from "../types/execution";
import type { ExecutionRequest } from "../types/execution";
import { type Language } from "../types/language";
import type { RunLimits } from "../types/limits";
import type { ProjectFile } from "../types/project";
import { decodeBase64ToBytes, decodeBase64Utf8, encodeBase64Utf8 } from "../lib/base64";

function toExecutionState(state: BackendExecutionState): ExecutionState {
  switch (state) {
    case "CREATED":
    case "QUEUED":
      return "QUEUED";
    case "RUNNING":
      return "RUNNING";
    case "COMPLETED":
      return "COMPLETED";
    case "FAILED":
      return "FAILED";
    case "CANCELLED":
      return "CANCELLED";
    default:
      return "FAILED";
  }
}

export function useExecution() {
  const [stdout, setStdout] = useState("");
  const [stderr, setStderr] = useState("");
  const [status, setStatus] = useState<ExecutionState>("IDLE");

  const activeJobId = useRef<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const finishedRef = useRef(false);
  const cancelRequestedRef = useRef(false);
  const startingRef = useRef(false);

  const run = async (
    files: ProjectFile[],
    language: Language,
    limits?: RunLimits,
    stdin = "",
  ) => {
    finishedRef.current = false;
    cancelRequestedRef.current = false;
    startingRef.current = true;
    setStdout("");
    setStderr("");
    setStatus("QUEUED");

    try {
      const requestPayload: ExecutionRequest = {
        language: language.id,
        files: files.map((file) => ({
          path: file.path,
          contents: encodeBase64Utf8(file.contents),
        })),
      };
      if (stdin) {
        requestPayload.stdin = encodeBase64Utf8(stdin);
      }

      const wireLimits: NonNullable<ExecutionRequest["limits"]> = {};
      if (limits?.wallTimeSec != null) {
        wireLimits.wall_time_ms = Math.round(limits.wallTimeSec * 1000);
      }
      if (limits?.cpuTimeSec != null) {
        wireLimits.cpu_limit_ms = Math.round(limits.cpuTimeSec * 1000);
      }
      if (limits?.memoryMb != null) {
        wireLimits.memory_limit_bytes = Math.round(limits.memoryMb * 1024 * 1024);
      }
      if (limits?.pidsLimit != null) {
        wireLimits.pids_limit = limits.pidsLimit;
      }
      if (limits?.fileSizeMb != null) {
        wireLimits.file_size_limit_bytes = Math.round(limits.fileSizeMb * 1024 * 1024);
      }
      if (Object.keys(wireLimits).length > 0) {
        requestPayload.limits = wireLimits;
      }

      const jobId = await createExecution(requestPayload);
      activeJobId.current = jobId;
      startingRef.current = false;
      console.debug("execution:run:started", {
        jobId,
        language: language.id,
        files: files.length,
      });

      if (cancelRequestedRef.current) {
        try {
          await cancelExecution(jobId);
          finishedRef.current = true;
          setStatus("CANCELLED");
          return;
        } catch (err) {
          cancelRequestedRef.current = false;
          console.error("Failed to cancel pending execution:", err);
        }
      }

      const stdoutDecoder = new TextDecoder();
      const stderrDecoder = new TextDecoder();
      const flushDecodedOutput = () => {
        const stdoutTail = stdoutDecoder.decode();
        const stderrTail = stderrDecoder.decode();
        if (stdoutTail) setStdout((prev) => prev + stdoutTail);
        if (stderrTail) setStderr((prev) => prev + stderrTail);
      };

      const reconcileTerminalState = async () => {
        try {
          const detail = await getExecution(jobId);
          if (activeJobId.current !== jobId) return;
          if (!detail) return;
          if (detail.result) {
            const finalStdout = detail.result.stdout
              ? decodeBase64Utf8(detail.result.stdout)
              : "";
            const finalStderr = detail.result.stderr
              ? decodeBase64Utf8(detail.result.stderr)
              : "";
            setStdout((prev) =>
              finalStdout.length >= prev.length ? finalStdout : prev,
            );
            setStderr((prev) =>
              finalStderr.length >= prev.length ? finalStderr : prev,
            );
          }
          if (finishedRef.current) return;
          setStatus(toExecutionState(detail.state));
        } catch (err) {
          console.error("Failed to reconcile execution state:", err);
          if (activeJobId.current === jobId && !finishedRef.current) {
            setStatus("FAILED");
          }
        }
      };

      wsRef.current = connectExecutionStream(
        jobId,
        (msg) => {
          if (msg.type === EventType.STARTED) {
            if (!cancelRequestedRef.current) setStatus("RUNNING");
          } else if (msg.type === EventType.STDOUT && msg.data) {
            const text = stdoutDecoder.decode(
              decodeBase64ToBytes(msg.data),
              { stream: true },
            );
            if (text) setStdout((prev) => prev + text);
          } else if (msg.type === EventType.STDERR && msg.data) {
            const text = stderrDecoder.decode(
              decodeBase64ToBytes(msg.data),
              { stream: true },
            );
            if (text) setStderr((prev) => prev + text);
          } else if (msg.type === EventType.FINISHED) {
            console.debug("execution:run:finished", { jobId });
            finishedRef.current = true;
            flushDecodedOutput();
            setStatus(
              cancelRequestedRef.current ? "CANCELLED" : "COMPLETED",
            );
            void reconcileTerminalState();
          }
        },
        () => {
          flushDecodedOutput();
          if (finishedRef.current) return;
          void reconcileTerminalState();
        },
        (err) => {
          if (finishedRef.current) return;
          console.error("WebSocket Error:", err);
          setStatus((current) =>
            current === "RUNNING" || current === "QUEUED" ? "FAILED" : current,
          );
        },
      );
    } catch (err) {
      startingRef.current = false;
      console.error(err);
      setStderr(`System Error: ${err}`);
      setStatus("FAILED");
    }
  };

  const cancel = async () => {
    const jobId = activeJobId.current;
    cancelRequestedRef.current = true;
    if (!jobId) {
      if (!startingRef.current) cancelRequestedRef.current = false;
      return;
    }
    try {
      console.debug("execution:cancel", { jobId });
      await cancelExecution(jobId);
      finishedRef.current = true;
      setStatus("CANCELLED");
      if (wsRef.current) wsRef.current.close();
    } catch (err) {
      cancelRequestedRef.current = false;
      console.error("Failed to cancel:", err);
    }
  };

  const clear = () => {
    setStdout("");
    setStderr("");
    setStatus("IDLE");
  };

  return { status, stdout, stderr, run, cancel, clear };
}
