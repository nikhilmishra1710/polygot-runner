import { useState } from "react";
import { type Language } from "../types/language";
import { type ExecutionState } from "../types/execution";
import {
  type RunLimits,
  DEFAULT_RUN_LIMITS,
  hasCustomLimits,
} from "../types/limits";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { cn } from "./ui/cn";
import { useNavigate } from "react-router-dom";

interface HeaderProps {
  languages: Language[];
  selectedLanguage: Language;
  onLanguageChange: (language: Language) => void;
  status: ExecutionState;
  onRun: () => void;
  onCancel: () => void;
  onOpenPalette: () => void;
  limits: RunLimits;
  onLimitsChange: (limits: RunLimits) => void;
}

interface LimitInputProps {
  label: string;
  unit: string;
  value?: number;
  defaultValue: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number | undefined) => void;
}

function LimitInput({
  label,
  unit,
  value,
  defaultValue,
  min,
  max,
  step,
  onChange,
}: LimitInputProps) {
  return (
    <label className="mb-2 flex items-center justify-between gap-2">
      <span className="text-[12px] text-g-muted">{label}</span>
      <span className="flex items-center gap-1.5">
        <Input
          type="number"
          aria-label={`${label} (${unit})`}
          className="h-7 w-20 px-2 text-right text-[12px]"
          value={value ?? ""}
          min={min}
          max={max}
          step={step}
          placeholder={String(defaultValue)}
          onChange={(e) => {
            const raw = e.target.value;
            onChange(raw === "" ? undefined : Number(raw));
          }}
        />
        <span className="w-8 text-[11px] text-g-muted">{unit}</span>
      </span>
    </label>
  );
}

export default function Header({
  languages,
  selectedLanguage,
  onLanguageChange,
  status,
  onRun,
  onCancel,
  onOpenPalette,
  limits,
  onLimitsChange,
}: HeaderProps) {
  const running = status === "RUNNING" || status === "QUEUED";
  const disabled = running;
  const navigate = useNavigate();
  const [limitsOpen, setLimitsOpen] = useState(false);

  const setLimit = (key: keyof RunLimits, value: number | undefined) => {
    onLimitsChange({ ...limits, [key]: value });
  };

  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b border-g-line bg-g-bg px-4">
      <div className="flex items-center gap-2.5 text-[15px] font-semibold tracking-tight text-g-ink">
        <span className="grid h-[22px] w-[22px] place-items-center rounded-[5px] border-[1.5px] border-g-ink font-mono text-[12px]">
          &gt;_
        </span>
        Polyglot Runtime
      </div>

      <div
        role="group"
        aria-label="Language"
        className="ml-2 flex overflow-hidden rounded-md border border-g-line"
      >
        {languages.map((lang) => {
          const active = lang.id === selectedLanguage.id;
          return (
            <button
              key={lang.id}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => onLanguageChange(lang)}
              className={cn(
                "border-r border-g-line px-4 py-1.5 text-[13.5px] font-medium transition-colors last:border-r-0 disabled:opacity-50",
                active
                  ? "text-g-ink shadow-[inset_0_-2px_0_var(--color-accent)]"
                  : "text-g-muted hover:text-g-ink",
              )}
            >
              {lang.name}
            </button>
          );
        })}
      </div>

      <div className="flex-1" />

      <button
        type="button"
        onClick={onOpenPalette}
        className="rounded border border-g-line px-2 py-1 font-mono text-[11px] text-g-muted transition-colors hover:text-g-ink"
        aria-label="Open command palette"
      >
        ⌘K
      </button>

      <div className="relative">
        <button
          type="button"
          onClick={() => setLimitsOpen((open) => !open)}
          aria-expanded={limitsOpen}
          aria-haspopup="dialog"
          className={cn(
            "relative rounded border border-g-line px-3 py-1.5 text-[13px] transition-colors hover:text-g-ink",
            limitsOpen ? "text-g-ink" : "text-g-muted",
          )}
        >
          Limits
          {hasCustomLimits(limits) && (
            <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-accent" />
          )}
        </button>

        {limitsOpen && (
          <>
            <button
              type="button"
              aria-label="Close limits"
              tabIndex={-1}
              className="fixed inset-0 z-40 cursor-default bg-transparent"
              onClick={() => setLimitsOpen(false)}
            />
            <div
              role="dialog"
              aria-label="Run limits"
              className="absolute right-0 top-full z-50 mt-2 w-64 rounded-md border border-g-line bg-g-panel p-3 shadow-xl"
            >
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[13px] font-medium text-g-ink">Run limits</span>
                <button
                  type="button"
                  className="text-[11px] text-g-muted hover:text-g-ink"
                  onClick={() => onLimitsChange({ ...DEFAULT_RUN_LIMITS })}
                >
                  Reset
                </button>
              </div>

              <LimitInput
                label="Wall time"
                unit="s"
                value={limits.wallTimeSec}
                defaultValue={DEFAULT_RUN_LIMITS.wallTimeSec}
                min={1}
                max={300}
                step={1}
                onChange={(v) => setLimit("wallTimeSec", v)}
              />
              <LimitInput
                label="CPU time"
                unit="s"
                value={limits.cpuTimeSec}
                defaultValue={DEFAULT_RUN_LIMITS.cpuTimeSec}
                min={0.1}
                max={300}
                step={0.1}
                onChange={(v) => setLimit("cpuTimeSec", v)}
              />
              <LimitInput
                label="Memory"
                unit="MB"
                value={limits.memoryMb}
                defaultValue={DEFAULT_RUN_LIMITS.memoryMb}
                min={16}
                max={2048}
                step={16}
                onChange={(v) => setLimit("memoryMb", v)}
              />
              <LimitInput
                label="Processes"
                unit="pids"
                value={limits.pidsLimit}
                defaultValue={DEFAULT_RUN_LIMITS.pidsLimit}
                min={1}
                max={1024}
                step={1}
                onChange={(v) => setLimit("pidsLimit", v)}
              />
              <LimitInput
                label="File size"
                unit="MB"
                value={limits.fileSizeMb}
                defaultValue={DEFAULT_RUN_LIMITS.fileSizeMb}
                min={1}
                max={100}
                step={1}
                onChange={(v) => setLimit("fileSizeMb", v)}
              />

              <p className="mt-1 text-[11px] leading-snug text-g-muted">
                Defaults are pre-filled. Clear a field to use the server default.
              </p>
            </div>
          </>
        )}
      </div>

      <Button
        size="sm"
        className="h-9 px-4 text-sm"
        onClick={() => navigate("/history")}
      >
        History
      </Button>

      <Button onClick={onRun} disabled={running} size="sm" className="h-9 px-4 text-sm">
        Run
      </Button>
      {running && (
        <Button onClick={onCancel} variant="destructive" size="sm" className="h-9 px-4 text-sm">
          Cancel
        </Button>
      )}
    </header>
  );
}
