import { useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { cn } from "./ui/cn";

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: PaletteAction[];
}

export default function CommandPalette({ open, onOpenChange, actions }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => a.label.toLowerCase().includes(q));
  }, [actions, query]);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setQuery("");
      setActive(0);
    }
    onOpenChange(next);
  };

  const runAction = (action: PaletteAction) => {
    onOpenChange(false);
    action.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const action = filtered[active];
      if (action) runAction(action);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in" />
        <Dialog.Content
          onKeyDown={onKeyDown}
          className="fixed left-1/2 top-[14%] z-50 w-[min(560px,92vw)] -translate-x-1/2 overflow-hidden rounded-md border border-g-line bg-g-panel text-g-ink shadow-2xl"
        >
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Dialog.Description className="sr-only">
            Search and run a command
          </Dialog.Description>
          <div className="flex items-center gap-3 border-b border-g-line px-4">
            <span className="font-mono text-[13px] text-g-muted">›</span>
            <input
              ref={inputRef}
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              placeholder="Type a command…"
              className="h-12 flex-1 bg-transparent text-[15px] text-g-ink outline-none placeholder:text-g-muted"
            />
            <kbd className="rounded border border-g-line px-1.5 py-0.5 font-mono text-[11px] text-g-muted">
              esc
            </kbd>
          </div>
          <ul className="max-h-[320px] overflow-auto py-1.5">
            {filtered.length === 0 && (
              <li className="px-4 py-3 text-sm text-g-muted">No matching commands.</li>
            )}
            {filtered.map((action, i) => (
              <li key={action.id}>
                <button
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => runAction(action)}
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors",
                    i === active ? "bg-accent text-accent-ink" : "text-g-ink hover:bg-g-line/60",
                  )}
                >
                  <span className="flex-1">{action.label}</span>
                  {action.hint && (
                    <span
                      className={cn(
                        "font-mono text-[11px]",
                        i === active ? "text-accent-ink/70" : "text-g-muted",
                      )}
                    >
                      {action.hint}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}