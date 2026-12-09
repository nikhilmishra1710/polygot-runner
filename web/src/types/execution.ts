export type ExecutionState =
  | "IDLE"
  | "QUEUED"
  | "RUNNING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export type BackendExecutionState =
  | "CREATED"
  | "QUEUED"
  | "RUNNING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export const EventType = {
  STARTED: 0,
  STDOUT: 1,
  STDERR: 2,
  FINISHED: 3,
} as const;

export type EventType = (typeof EventType)[keyof typeof EventType];

export interface StreamMessage {
  type: EventType;
  data?: string;
}

export interface ExecutionHistoryItem {
  id: string;
  state: BackendExecutionState;
  createdAt: string;
  language: string;
  durationMs?: number | null;
  memoryBytes?: number | null;
}

export interface JobResult {
  exit_code: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
  memory_bytes: number;
  timed_out: boolean;
  started_at?: string;
  finished_at?: string;
}

export interface ExecutionDetail extends ExecutionHistoryItem {
  request: ExecutionRequest;
  result?: JobResult;
}

export interface ExecutionRequest {
  language: string;
  files: Array<{
    path: string;
    contents: string;
  }>;
  stdin?: string;
  limits?: {
    wall_time_ms?: number;
    cpu_limit_ms?: number;
    memory_limit_bytes?: number;
    pids_limit?: number;
    file_size_limit_bytes?: number;
    max_open_files?: number;
  };
}
