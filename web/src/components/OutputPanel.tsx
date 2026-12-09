import { type ExecutionState } from "../types/execution";

export type ConsoleTab = "output" | "input";

interface OutputPanelProps {
  stdout: string;
  stderr: string;
  status: ExecutionState;
  stdin: string;
  activeTab: ConsoleTab;
  onTabChange: (tab: ConsoleTab) => void;
  onStdinChange: (value: string) => void;
  onClear?: () => void;
}

export default function OutputPanel({
  stdout,
  stderr,
  status,
  stdin,
  activeTab,
  onTabChange,
  onStdinChange,
  onClear,
}: OutputPanelProps) {
  const hasOutput = stdout.length > 0 || stderr.length > 0;
  const queued = status === "QUEUED";
  const running = status === "RUNNING" || queued;

  return (
    <div className="flex h-full flex-col bg-g-bg">
      <div className="flex h-10 items-center gap-1 border-b border-g-line px-3 text-sm text-g-ink">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "output"}
          onClick={() => onTabChange("output")}
          className={`h-full border-b-2 px-2 text-sm transition-colors ${
            activeTab === "output"
              ? "border-accent text-g-ink"
              : "border-transparent text-g-muted hover:text-g-ink"
          }`}
        >
          Output
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "input"}
          onClick={() => onTabChange("input")}
          className={`h-full border-b-2 px-2 text-sm transition-colors ${
            activeTab === "input"
              ? "border-accent text-g-ink"
              : "border-transparent text-g-muted hover:text-g-ink"
          }`}
        >
          Input
        </button>
        {activeTab === "output" && onClear && hasOutput && (
          <button
            type="button"
            onClick={onClear}
            className="ml-auto text-xs text-g-muted transition-colors hover:text-g-ink"
          >
            Clear
          </button>
        )}
      </div>

      {activeTab === "output" ? (
        <div className="flex-1 overflow-auto p-4 font-mono text-[13px] leading-relaxed">
          {!hasOutput && status === "IDLE" && (
            <div className="text-g-muted">No output yet.</div>
          )}
          {!hasOutput && status === "RUNNING" && (
            <div className="animate-pulse text-g-muted">Running…</div>
          )}
          {!hasOutput && queued && (
            <div className="animate-pulse text-g-muted">Queued…</div>
          )}

          {hasOutput && (
            <div className="flex flex-col gap-4">
              {stdout && (
                <div>
                  <div className="mb-1 font-sans text-[12.5px] font-medium text-g-muted">
                    stdout
                  </div>
                  <pre className="m-0 whitespace-pre-wrap text-emerald-300">
                    {stdout}
                  </pre>
                </div>
              )}
              {stderr && (
                <div>
                  <div className="mb-1 font-sans text-[12.5px] font-medium text-rose-300">
                    stderr
                  </div>
                  <pre className="m-0 whitespace-pre-wrap text-rose-300">
                    {stderr}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col p-4">
          <label
            htmlFor="stdin-input"
            className="mb-1 font-sans text-[12.5px] font-medium text-g-muted"
          >
            Standard input
          </label>
          <textarea
            id="stdin-input"
            aria-label="Standard input"
            value={stdin}
            onChange={(event) => onStdinChange(event.target.value)}
            disabled={running}
            spellCheck={false}
            placeholder="Input sent to the program when the run starts."
            className="min-h-0 flex-1 resize-none rounded border border-g-line bg-g-bg p-3 font-mono text-[13px] leading-relaxed text-g-ink outline-none transition-colors placeholder:text-g-muted focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
          />
          <p className="mt-2 text-[11px] leading-snug text-g-muted">
            {queued
              ? "Input is locked while the execution is queued."
              : running
                ? "Input is locked while the execution is running."
                : "Sent to the process when the run starts."}
          </p>
        </div>
      )}
    </div>
  );
}
