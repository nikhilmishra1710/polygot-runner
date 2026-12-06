// src/hooks/useExecution.ts
import { useState, useRef } from "react";
import {
  createExecution,
  cancelExecution,
  connectExecutionStream,
} from "../api/execution";
import { type ExecutionState, EventType } from "../types/execution";
import type { ExecutionRequest } from "../types/execution";
import { type Language } from "../types/language";
import type { RunLimits } from "../types/limits";

export function useExecution() {
  const [stdout, setStdout] = useState("");
  const [stderr, setStderr] = useState("");
  const [status, setStatus] = useState<ExecutionState>("IDLE");

  const activeJobId = useRef<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const run = async (code: string, language: Language, limits?: RunLimits) => {
    setStdout("");
    setStderr("");
    setStatus("RUNNING");

    try {
      const requestPayload: ExecutionRequest = {
        language: language.id,
        files: [{ path: language.fileName, contents: btoa(code) }],
      };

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
      console.debug("execution:run:started", { jobId, language: language.id });

      wsRef.current = connectExecutionStream(
        jobId,
        (msg) => {
          if (msg.type === EventType.STDOUT && msg.data) {
            const data = msg.data;
            setStdout((prev) => prev + atob(data));
          } else if (msg.type === EventType.STDERR && msg.data) {
            const data = msg.data;
            setStderr((prev) => prev + atob(data));
          } else if (msg.type === EventType.FINISHED) {
            console.debug("execution:run:finished", { jobId });
            setStatus("COMPLETED");
          }
        },
        () =>
          setStatus((current) =>
            current === "RUNNING" ? "COMPLETED" : current,
          ),
        (err) => {
          console.error("WebSocket Error:", err);
          setStatus("FAILED");
        },
      );
    } catch (err) {
      console.error(err);
      setStderr(`System Error: ${err}`);
      setStatus("FAILED");
    }
  };

  const cancel = async () => {
    if (!activeJobId.current) return;
    try {
      console.debug("execution:cancel", { jobId: activeJobId.current });
      await cancelExecution(activeJobId.current);
      setStatus("CANCELLED");
      if (wsRef.current) wsRef.current.close();
    } catch (err) {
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
