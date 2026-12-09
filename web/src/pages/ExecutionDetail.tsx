import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useLocation } from "react-router-dom";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { cn } from "../components/ui/cn";
import { connectExecutionStream, type ExecutionDetail as ExecutionDetailResponse, EventType } from "../api/execution";
import type { BackendExecutionState } from "../types/execution";
import { DEFAULT_LIMITS } from "../types/limits";
import { decodeBase64ToBytes, decodeBase64Utf8 } from "../lib/base64";

const STATE_CONFIG: Record<BackendExecutionState, { badge: string }> = {
  CREATED: { badge: "bg-gray-600 text-white border-gray-600/30" },
  QUEUED: { badge: "bg-sky-600 text-white border-sky-600/30" },
  RUNNING: { badge: "bg-accent text-accent-ink border-accent/30" },
  COMPLETED: { badge: "bg-emerald-600 text-white border-emerald-600/30" },
  FAILED: { badge: "bg-rose-600 text-white border-rose-600/30" },
  CANCELLED: { badge: "bg-amber-600 text-white border-amber-600/30" },
};

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString();
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatMemory(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function truncateId(id: string, len = 12): string {
  return id.length > len ? id.slice(0, len) + "..." : id;
}

export default function ExecutionDetail() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<ExecutionDetailResponse | null>(
    (location.state as { detail?: ExecutionDetailResponse })?.detail ?? null
  );
  const [loading, setLoading] = useState(!detail);
  const [error, setError] = useState<string | null>(null);
  const [activeLeftTab, setActiveLeftTab] = useState<"files" | "config">("files");
  const [activeRightTab, setActiveRightTab] = useState<"output" | "meta">("output");
  const [stdout, setStdout] = useState("");
  const [stderr, setStderr] = useState("");
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!id) return;
    if (detail) return;

    const fetchDetail = async () => {
      setLoading(true);
      try {
        const { getExecution } = await import("../api/execution");
        const data = await getExecution(id);
        setDetail(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load execution");
      } finally {
        setLoading(false);
      }
    };
    fetchDetail();
  }, [id, detail]);

  useEffect(() => {
    if (!detail || !id) return;
    const stdoutDecoder = new TextDecoder();
    const stderrDecoder = new TextDecoder();

    wsRef.current = connectExecutionStream(
      id,
      (msg) => {
        if (msg.type === EventType.STARTED) {
          setDetail((prev) =>
            prev && prev.state === "QUEUED"
              ? { ...prev, state: "RUNNING" }
              : prev,
          );
        } else if (msg.type === EventType.STDOUT && msg.data) {
          const text = stdoutDecoder.decode(decodeBase64ToBytes(msg.data), {
            stream: true,
          });
          if (text) setStdout((prev) => prev + text);
        } else if (msg.type === EventType.STDERR && msg.data) {
          const text = stderrDecoder.decode(decodeBase64ToBytes(msg.data), {
            stream: true,
          });
          if (text) setStderr((prev) => prev + text);
        }
      },
      () => {},
      () => {}
    );

    return () => {
      wsRef.current?.close();
    };
  }, [id, detail]);

  const handleRerun = () => {
    if (!detail) return;
    const preloadFiles = (detail.request?.files ?? []).map((file) => ({
      path: file.path,
      contents: file.contents ? decodeBase64Utf8(file.contents) : "",
    }));
    const preloadLanguage = detail.request?.language ?? detail.language;
    const preloadStdin = detail.request?.stdin
      ? decodeBase64Utf8(detail.request.stdin)
      : "";
    navigate("/ide", {
      state: { preloadFiles, preloadLanguage, preloadStdin },
    });
  };

  const handleCopyId = () => {
    if (!detail) return;
    navigator.clipboard.writeText(detail.id);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-g-bg text-g-ink">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent" />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-g-bg text-g-ink">
        <div className="text-center">
          <h2 className="text-lg font-medium mb-2">Execution not found</h2>
          <p className="text-g-muted mb-4">{error ?? "Unknown error"}</p>
          <Button onClick={() => navigate("/history")}>Back to History</Button>
        </div>
      </div>
    );
  }

  const cfg = STATE_CONFIG[detail.state as BackendExecutionState] ?? {
    badge: "bg-gray-600 text-white border-gray-600/30"
  };

  const files = (detail.request?.files ?? []).map(
    (f: { path: string; contents: string }) => ({
      path: f.path,
      content: f.contents ? decodeBase64Utf8(f.contents) : "",
    }),
  );

  return (
    <div className="min-h-screen flex flex-col bg-g-bg text-g-ink">
      <header className="flex h-14 shrink-0 items-center gap-4 border-b border-g-line bg-g-bg px-4">
        <button
          onClick={() => navigate("/history")}
          className="flex items-center gap-1.5 text-g-muted hover:text-g-ink transition-colors"
          aria-label="Back to history"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          <span className="text-sm font-medium">History</span>
        </button>
        <div className="flex-1" />
        <span className="px-3 py-1 text-xs font-mono text-g-muted bg-g-panel rounded">{truncateId(detail.id)}</span>
        <Button size="sm" onClick={handleRerun}>Re-run</Button>
        <Button size="sm" onClick={handleCopyId}>Copy ID</Button>
      </header>

      <div className="flex-1 flex overflow-hidden">
        <div className="w-1/2 border-r border-g-line bg-g-panel flex flex-col min-w-0">
          <div className="flex h-10 items-center border-b border-g-line px-4 text-sm font-medium">
            <div className="flex gap-1" role="tablist">
              <button
                role="tab"
                aria-selected={activeLeftTab === "files"}
                onClick={() => setActiveLeftTab("files")}
                className={cn(
                  "px-3 py-1.5 rounded-t-md transition-colors",
                  activeLeftTab === "files"
                    ? "text-g-ink bg-g-bg border-b-2 border-accent"
                    : "text-g-muted hover:text-g-ink"
                )}
              >
                Files
              </button>
              <button
                role="tab"
                aria-selected={activeLeftTab === "config"}
                onClick={() => setActiveLeftTab("config")}
                className={cn(
                  "px-3 py-1.5 rounded-t-md transition-colors",
                  activeLeftTab === "config"
                    ? "text-g-ink bg-g-bg border-b-2 border-accent"
                    : "text-g-muted hover:text-g-ink"
                )}
              >
                Config
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-4" role="tabpanel">
            {activeLeftTab === "files" && (
              <div className="space-y-4">
                {files.map((file, idx) => (
                  <div key={idx}>
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-mono text-[12.5px] text-g-muted">{file.path}</span>
                      <span className="text-xs text-g-muted capitalize">{detail.request?.language ?? detail.language}</span>
                    </div>
                    <pre className="m-0 whitespace-pre-wrap bg-g-bg rounded p-4 text-g-ink font-mono text-[13px] leading-relaxed overflow-auto max-h-[60vh]">
                      {file.content || "(empty)"}
                    </pre>
                  </div>
                ))}
              </div>
            )}
            {activeLeftTab === "config" && (
              <div className="space-y-3 font-mono text-sm">
                <div className="flex justify-between"><span className="text-g-muted">Language:</span><span className="capitalize">{detail.request?.language ?? detail.language}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">Wall Time:</span><span>{detail.request?.limits?.wall_time_ms ?? DEFAULT_LIMITS.wallTimeMs}ms</span></div>
                <div className="flex justify-between"><span className="text-g-muted">CPU Limit:</span><span>{detail.request?.limits?.cpu_limit_ms ?? DEFAULT_LIMITS.cpuLimitMs}ms</span></div>
                <div className="flex justify-between"><span className="text-g-muted">Memory Limit:</span><span>{formatMemory(detail.request?.limits?.memory_limit_bytes ?? DEFAULT_LIMITS.memoryBytes)}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">PID Limit:</span><span>{detail.request?.limits?.pids_limit ?? DEFAULT_LIMITS.pids}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">File Size Limit:</span><span>{formatMemory(detail.request?.limits?.file_size_limit_bytes ?? DEFAULT_LIMITS.fileSizeBytes)}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">Network:</span><span className="text-rose-300">Disabled</span></div>
              </div>
            )}
          </div>
        </div>

        <div className="w-1/2 bg-g-panel flex flex-col min-w-0">
          <div className="flex h-10 items-center border-b border-g-line px-4 text-sm font-medium">
            <div className="flex gap-1" role="tablist">
              <button
                role="tab"
                aria-selected={activeRightTab === "output"}
                onClick={() => setActiveRightTab("output")}
                className={cn(
                  "px-3 py-1.5 rounded-t-md transition-colors",
                  activeRightTab === "output"
                    ? "text-g-ink bg-g-bg border-b-2 border-accent"
                    : "text-g-muted hover:text-g-ink"
                )}
              >
                Output
              </button>
              <button
                role="tab"
                aria-selected={activeRightTab === "meta"}
                onClick={() => setActiveRightTab("meta")}
                className={cn(
                  "px-3 py-1.5 rounded-t-md transition-colors",
                  activeRightTab === "meta"
                    ? "text-g-ink bg-g-bg border-b-2 border-accent"
                    : "text-g-muted hover:text-g-ink"
                )}
              >
                Metadata
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-4" role="tabpanel">
            {activeRightTab === "output" && (
              <div className="space-y-4">
                <div>
                  <div className="mb-1 font-sans text-[12.5px] font-medium text-g-muted">stdout</div>
                  <pre className="m-0 whitespace-pre-wrap text-emerald-300 font-mono text-[13px] leading-relaxed bg-g-bg rounded p-4 min-h-[200px] max-h-[60vh] overflow-auto">
                    {stdout || <span className="text-g-muted">(no output)</span>}
                  </pre>
                </div>
                <div>
                  <div className="mb-1 font-sans text-[12.5px] font-medium text-rose-300">stderr</div>
                  <pre className="m-0 whitespace-pre-wrap text-rose-300 font-mono text-[13px] leading-relaxed bg-g-bg rounded p-4 min-h-[100px] max-h-[30vh] overflow-auto">
                    {stderr || <span className="text-g-muted">(empty)</span>}
                  </pre>
                </div>
                {detail.result && (
                  <div className="flex items-center gap-3 pt-4 border-t border-g-line">
                    <Badge variant="outline" className={cfg.badge}>
                      {detail.state}
                    </Badge>
                    <span className="text-g-muted">Exit: {detail.result.exit_code}</span>
                    <span className="text-g-muted">Duration: {formatDuration(detail.result.duration_ms)}</span>
                    <span className="text-g-muted">Memory: {formatMemory(detail.result.memory_bytes)}</span>
                  </div>
                )}
              </div>
            )}
            {activeRightTab === "meta" && detail.result && (
              <div className="space-y-3 font-mono text-sm">
                <div className="flex justify-between"><span className="text-g-muted">Job ID:</span><span className="font-mono text-[11px] break-all">{detail.id}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">State:</span><Badge variant="outline" className={cfg.badge}>{detail.state}</Badge></div>
                <div className="flex justify-between"><span className="text-g-muted">Created:</span><span>{formatTimestamp(detail.createdAt)}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">Started:</span><span>{detail.result.started_at ? formatTimestamp(detail.result.started_at) : "N/A"}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">Finished:</span><span>{detail.result.finished_at ? formatTimestamp(detail.result.finished_at) : "N/A"}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">Duration:</span><span>{formatDuration(detail.result.duration_ms)}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">Peak Memory:</span><span>{formatMemory(detail.result.memory_bytes)}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">Timed Out:</span><span className={detail.result.timed_out ? "text-rose-300" : "text-emerald-300"}>{detail.result.timed_out ? "Yes" : "No"}</span></div>
                <div className="flex justify-between"><span className="text-g-muted">Exit Code:</span><span>{detail.result.exit_code}</span></div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}