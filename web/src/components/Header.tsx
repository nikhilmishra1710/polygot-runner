import { type Language } from "../types/language";
import { type ExecutionState } from "../types/execution";
import { Button } from "./ui/Button";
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
}

export default function Header({
  languages,
  selectedLanguage,
  onLanguageChange,
  status,
  onRun,
  onCancel,
  onOpenPalette,
}: HeaderProps) {
  const running = status === "RUNNING";
  const disabled = running;
  const navigate = useNavigate();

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