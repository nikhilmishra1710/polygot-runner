import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useHistory } from "../hooks/useHistory";
import { Button } from "../components/ui/Button";
import { Badge } from "../components/ui/Badge";
import { cn } from "../components/ui/cn";
import type { BackendExecutionState } from "../types/execution";

const STATE_CONFIG: Record<BackendExecutionState, { label: string; dot: string; badge: string }> = {
  CREATED: { label: "CREATED", dot: "bg-gray-500", badge: "bg-gray-600 text-white border-gray-600/30" },
  QUEUED: { label: "QUEUED", dot: "bg-sky-500", badge: "bg-sky-600 text-white border-sky-600/30" },
  RUNNING: { label: "RUN", dot: "bg-accent animate-pulse", badge: "bg-accent text-accent-ink border-accent/30" },
  COMPLETED: { label: "OK", dot: "bg-emerald-500", badge: "bg-emerald-600 text-white border-emerald-600/30" },
  FAILED: { label: "ERR", dot: "bg-rose-500", badge: "bg-rose-600 text-white border-rose-600/30" },
  CANCELLED: { label: "CAN", dot: "bg-amber-500", badge: "bg-amber-600 text-white border-amber-600/30" },
};

function formatRelativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${days}d ago`;
}

function formatDuration(ms: number | null): string {
  if (ms === null) return "running...";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatMemory(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export default function History() {
  const navigate = useNavigate();
  const { items, loading, error, refetch, fetchDetail } = useHistory();
  const [filter, setFilter] = useState<BackendExecutionState | "all">("all");
  const [search, setSearch] = useState("");

  useEffect(() => {
    refetch();
  }, [refetch]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (filter !== "all" && item.state !== filter) return false;
      if (search && !item.id.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [items, filter, search]);

  const handleView = async (jobId: string) => {
    const detail = await fetchDetail(jobId);
    if (detail) {
      navigate(`/history/${jobId}`, { state: { detail } });
    } else {
      navigate(`/history/${jobId}`);
    }
  };

  const handleCancel = async (jobId: string) => {
    try {
      const { cancelExecution } = await import("../api/execution");
      await cancelExecution(jobId);
      refetch();
    } catch (err) {
      console.error("Failed to cancel:", err);
    }
  };

  const isActive = (state: BackendExecutionState) =>
    state === "RUNNING" || state === "QUEUED";
  const isQueued = (state: BackendExecutionState) => state === "QUEUED";

  return (
    <div className="min-h-screen flex flex-col bg-g-bg text-g-ink">
      <div className="flex-1 overflow-auto p-6">
        <div className="max-w-6xl mx-auto">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <button
                onClick={() => navigate("/ide")}
                className="flex items-center gap-1.5 text-g-muted hover:text-g-ink transition-colors"
                aria-label="Back to IDE"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                </svg>
                <span className="text-sm font-medium">IDE</span>
              </button>
              <h1 className="text-2xl font-semibold tracking-tight">Execution History</h1>
            </div>
            <div className="flex items-center gap-3">
              <select
                value={filter}
                onChange={(e) => setFilter(e.target.value as BackendExecutionState | "all")}
                className="rounded border border-g-line bg-g-panel px-3 py-2 text-sm text-g-ink focus:outline-none focus:ring-2 focus:ring-accent"
                aria-label="Filter by status"
              >
                <option value="all">All Status</option>
                <option value="COMPLETED">Completed</option>
                <option value="FAILED">Failed</option>
                <option value="QUEUED">Queued</option>
                <option value="RUNNING">Running</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
              <input
                type="text"
                placeholder="Search by ID..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="rounded border border-g-line bg-g-panel px-3 py-2 text-sm text-g-ink focus:outline-none focus:ring-2 focus:ring-accent w-64"
              />
            </div>
          </div>

          {loading && (
            <div className="flex items-center justify-center py-12 text-g-muted">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-accent" />
              <span className="ml-3">Loading history...</span>
            </div>
          )}

          {error && (
            <div className="rounded border border-rose-600/30 bg-rose-600/10 p-4 text-rose-300 text-sm">
              {error}
              <Button variant="ghost" size="sm" className="ml-3" onClick={refetch}>
                Retry
              </Button>
            </div>
          )}

          {!loading && !error && filteredItems.length === 0 && (
            <div className="text-center py-16">
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-g-line mb-4">
                <svg className="w-8 h-8 text-g-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                </svg>
              </div>
              <h2 className="text-lg font-medium mb-1">No executions yet</h2>
              <p className="text-g-muted mb-6">Start coding in the IDE to see your history here</p>
              <Button onClick={() => navigate("/ide")}>Go to IDE →</Button>
            </div>
          )}

          {!loading && !error && filteredItems.length > 0 && (
            <div className="overflow-hidden rounded-md border border-g-line bg-g-panel scrollbar-thin">
              <table className="w-full text-sm" role="table">
                <thead className="bg-g-bg/50 border-b border-g-line">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium text-g-muted uppercase tracking-wider">Status</th>
                    <th className="px-4 py-3 text-left font-medium text-g-muted uppercase tracking-wider">Language</th>
                    <th className="px-4 py-3 text-left font-medium text-g-muted uppercase tracking-wider">Created</th>
                    <th className="px-4 py-3 text-left font-medium text-g-muted uppercase tracking-wider">Duration</th>
                    <th className="px-4 py-3 text-left font-medium text-g-muted uppercase tracking-wider">Memory</th>
                    <th className="px-4 py-3 text-left font-medium text-g-muted uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-g-line">
                  {filteredItems.map((item) => {
                    const cfg = STATE_CONFIG[item.state as BackendExecutionState] ?? { 
                      label: item.state, 
                      dot: "bg-gray-500", 
                      badge: "bg-gray-600 text-white border-gray-600/30" 
                    };
                    const active = isActive(item.state as BackendExecutionState);
                    const queued = isQueued(item.state as BackendExecutionState);
                    return (
                      <tr
                        key={item.id}
                        className="hover:bg-g-line/30 transition-colors cursor-pointer"
                        onClick={() => handleView(item.id)}
                      >
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-2">
                            <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
                            <Badge variant="outline" className={cfg.badge}>
                              {cfg.label}
                            </Badge>
                          </span>
                        </td>
                        <td className="px-4 py-3 font-medium capitalize">{item.language}</td>
                        <td className="px-4 py-3 text-g-muted font-mono text-[12px]">{formatRelativeTime(item.createdAt)}</td>
                        <td className={cn("px-4 py-3 font-mono", active && "text-accent")}>
                          {queued
                            ? "queued…"
                            : active
                              ? "running…"
                              : item.durationMs != null
                                ? formatDuration(item.durationMs)
                                : "—"}
                        </td>
                        <td className="px-4 py-3 text-g-muted font-mono text-[12px]">
                          {item.memoryBytes != null ? formatMemory(item.memoryBytes) : "—"}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0"
                              onClick={(e) => { e.stopPropagation(); handleView(item.id); }}
                              aria-label="View details"
                            >
                              👁
                            </Button>
                            {active && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 w-8 p-0 text-g-muted hover:text-rose-300"
                                onClick={(e) => { e.stopPropagation(); handleCancel(item.id); }}
                                aria-label="Cancel execution"
                              >
                                ✕
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}