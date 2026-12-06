import { EventType as EventTypeValue } from "../types/execution";
import type { StreamMessage, ExecutionRequest, ExecutionHistoryItem, ExecutionDetail, BackendExecutionState } from "../types/execution";
import api from "./axios";

export type { StreamMessage, ExecutionRequest, ExecutionHistoryItem, ExecutionDetail, BackendExecutionState };
export { EventTypeValue as EventType };

const API_WS_BASE = "ws://localhost:8080/v1";

export interface ExecutionRequestResponse {
  id: string;
}

export async function createExecution(
  request: ExecutionRequest,
): Promise<string> {
  const { data } = await api.post<ExecutionRequestResponse>(
    "/executions",
    request,
  );

  return data.id;
}

export async function cancelExecution(jobId: string): Promise<void> {
  const response = await api.post(`/executions/${jobId}/cancel`);

  if (response.status !== 204) {
    throw new Error("Failed to cancel execution");
  }
}

export async function listExecutions(): Promise<ExecutionHistoryItem[]> {
  const { data } = await api.get<{ exec: ExecutionHistoryItem[] }>("/executions");
  return data.exec ?? [];
}

export async function getExecution(jobId: string): Promise<ExecutionDetail> {
  const { data } = await api.get<ExecutionDetail>(`/executions/${jobId}`);
  return data;
}

export function connectExecutionStream(
  jobId: string,
  onMessage: (msg: StreamMessage) => void,
  onClose: () => void,
  onError: (err: Event) => void,
): WebSocket {
  const ws = new WebSocket(`${API_WS_BASE}/executions/${jobId}/stream`);

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data) as StreamMessage;
      onMessage(msg);
    } catch (err) {
      console.error("Failed to parse WS message", err);
    }
  };

  ws.onerror = onError;
  ws.onclose = onClose;

  return ws;
}
