import { type ExecutionState } from "../types/execution";

interface OutputPanelProps {
  stdout: string;
  stderr: string;
  status: ExecutionState;
  onClear?: () => void;
}

export default function OutputPanel({ stdout, stderr, status, onClear }: OutputPanelProps) {
  const hasOutput = stdout.length > 0 || stderr.length > 0;

  return (
    <div className="flex h-full flex-col bg-g-bg">
      <div className="flex h-10 items-center border-b border-g-line px-4 text-sm text-g-ink">
        Console
        {onClear && hasOutput && (
          <button
            type="button"
            onClick={onClear}
            className="ml-auto text-xs text-g-muted transition-colors hover:text-g-ink"
          >
            Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-auto p-4 font-mono text-[13px] leading-relaxed">
        {!hasOutput && status === "IDLE" && (
          <div className="text-g-muted">No output yet.</div>
        )}
        {!hasOutput && status === "RUNNING" && (
          <div className="animate-pulse text-g-muted">Running…</div>
        )}

        {hasOutput && (
          <div className="flex flex-col gap-4">
            {stdout && (
              <div>
                <div className="mb-1 font-sans text-[12.5px] font-medium text-g-muted">stdout</div>
                <pre className="m-0 whitespace-pre-wrap text-emerald-300">{stdout}</pre>
              </div>
            )}
            {stderr && (
              <div>
                <div className="mb-1 font-sans text-[12.5px] font-medium text-rose-300">stderr</div>
                <pre className="m-0 whitespace-pre-wrap text-rose-300">{stderr}</pre>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}