import type { ExecutionState } from "../types/execution";
import { cn } from "./ui/cn";

interface StatusBarProps {
  status: ExecutionState;
  languageName: string;
}

const stateConfig: Record<
  ExecutionState,
  { label: string; dot: string; text: string }
> = {
  IDLE: { label: "Idle", dot: "bg-g-muted", text: "text-g-muted" },
  QUEUED: { label: "Queued", dot: "bg-sky-400", text: "text-sky-300" },
  RUNNING: { label: "Running", dot: "bg-amber-400", text: "text-amber-300" },
  COMPLETED: { label: "Completed", dot: "bg-emerald-400", text: "text-emerald-300" },
  FAILED: { label: "Failed", dot: "bg-rose-400", text: "text-rose-300" },
  CANCELLED: { label: "Cancelled", dot: "bg-g-muted", text: "text-g-muted" },
};

export default function StatusBar({ status, languageName }: StatusBarProps) {
  const config = stateConfig[status];
  const running = status === "RUNNING" || status === "QUEUED";

  return (
    <div className="flex h-[34px] items-center border-t border-g-line bg-g-bg font-mono text-[12px] text-g-muted">
      <div className={cn("flex h-full items-center gap-2 border-r border-g-line px-3.5", config.text)}>
        <span
          className={cn(
            "h-[7px] w-[7px] rounded-full",
            config.dot,
            running && "animate-pulse",
          )}
        />
        {config.label}
      </div>
      <div className="flex h-full items-center border-r border-g-line px-3.5">{languageName}</div>
      <div className="flex h-full items-center border-r border-g-line px-3.5">UTF-8</div>
      <div className="ml-auto flex h-full items-center border-l border-g-line px-3.5">Spaces 4</div>
    </div>
  );
}