import { useCallback, useState } from "react";
import { listExecutions, getExecution } from "../api/execution";
import type { ExecutionHistoryItem, ExecutionDetail } from "../types/execution";

export function useHistory() {
  const [items, setItems] = useState<ExecutionHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listExecutions();
      setItems(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to load history";
      setError(message);
      console.error("History fetch error:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchDetail = useCallback(async (jobId: string): Promise<ExecutionDetail | null> => {
    try {
      return await getExecution(jobId);
    } catch (err) {
      console.error("Execution detail fetch error:", err);
      return null;
    }
  }, []);

  const refetch = useCallback(() => fetch(), [fetch]);

  return { items, loading, error, refetch, fetchDetail };
}