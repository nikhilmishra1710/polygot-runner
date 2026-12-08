import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import type { ProjectFile } from "../types/project";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { cn } from "./ui/cn";

interface LanguageRailProps {
  files: ProjectFile[];
  entryPath: string;
  activePath: string;
  onSelectFile: (path: string) => void;
  onAddFile: (path: string) => string | null;
  onRenameFile: (path: string, newPath: string) => string | null;
  onDeleteFile: (path: string) => string | null;
  error?: string | null;
  disabled?: boolean;
}

type FileDialog =
  | { mode: "add" }
  | { mode: "rename"; path: string };

function tagFor(path: string): string {
  const ext = path.includes(".") ? path.slice(path.lastIndexOf(".") + 1) : "";
  if (ext === "py") return "py";
  if (ext === "cpp" || ext === "cc" || ext === "cxx") return "c++";
  if (ext === "h" || ext === "hpp" || ext === "hh") return "h";
  return ext.slice(0, 2) || "file";
}

export default function LanguageRail({
  files,
  entryPath,
  activePath,
  onSelectFile,
  onAddFile,
  onRenameFile,
  onDeleteFile,
  error = null,
  disabled = false,
}: LanguageRailProps) {
  const [dialog, setDialog] = useState<FileDialog | null>(null);
  const [fileName, setFileName] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);

  const openDialog = (next: FileDialog) => {
    setFileName(next.mode === "rename" ? next.path : "");
    setDialogError(null);
    setDialog(next);
  };

  const closeDialog = (open: boolean) => {
    if (open) return;
    setDialog(null);
    setDialogError(null);
  };

  const submitDialog = (event: React.FormEvent) => {
    event.preventDefault();
    if (!dialog) return;
    const nextError =
      dialog.mode === "add"
        ? onAddFile(fileName)
        : onRenameFile(dialog.path, fileName);
    if (nextError) {
      setDialogError(nextError);
      return;
    }
    setDialog(null);
    setDialogError(null);
  };

  return (
    <div className="flex h-full flex-col overflow-auto bg-g-bg">
      <div className="flex items-center px-4 pb-2 pt-3">
        <span className="text-[13px] font-medium text-g-muted">Files</span>
        <button
          type="button"
          aria-label="Add file"
          disabled={disabled}
          onClick={() => openDialog({ mode: "add" })}
          className="ml-auto rounded border border-g-line px-1.5 font-mono text-[13px] leading-5 text-g-muted transition-colors hover:text-g-ink disabled:opacity-50"
        >
          +
        </button>
      </div>

      {files.map((file) => {
        const active = file.path === activePath;
        const isEntry = file.path === entryPath;
        return (
          <div
            key={file.path}
            className={cn(
              "flex items-center border-l-2 border-transparent pr-2 transition-colors",
              active
                ? "border-accent bg-g-panel text-g-ink"
                : "text-g-muted hover:text-g-ink",
            )}
          >
            <button
              type="button"
              aria-current={active ? "page" : undefined}
              data-file-path={file.path}
              disabled={disabled}
              onClick={() => onSelectFile(file.path)}
              className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-4 text-left text-sm disabled:opacity-50"
            >
              <span className="w-8 shrink-0 font-mono text-[11px] text-g-muted">
                {tagFor(file.path)}
              </span>
              <span className="truncate">{file.path}</span>
              {isEntry && (
                <span className="ml-auto shrink-0 font-mono text-[10px] text-g-muted">
                  entry
                </span>
              )}
            </button>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                aria-label={`Rename ${file.path}`}
                disabled={disabled || isEntry}
                onClick={() => openDialog({ mode: "rename", path: file.path })}
                className="rounded px-1 text-[11px] text-g-muted transition-colors hover:text-g-ink disabled:cursor-not-allowed disabled:opacity-30"
              >
                rename
              </button>
              <button
                type="button"
                aria-label={`Delete ${file.path}`}
                disabled={disabled || isEntry}
                onClick={() => onDeleteFile(file.path)}
                className="rounded px-1 text-[11px] text-g-muted transition-colors hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-30"
              >
                del
              </button>
            </div>
          </div>
        );
      })}

      {error && (
        <div role="alert" className="px-4 py-2 text-[11px] leading-snug text-rose-300">
          {error}
        </div>
      )}

      <div className="px-4 pb-2 pt-5 text-[13px] font-medium text-g-muted">Runtime</div>
      <div className="flex items-center gap-2.5 px-4 py-1.5 text-sm text-g-muted">
        <span className="w-8 font-mono text-[11px]">py</span> Python 3.12
      </div>
      <div className="flex items-center gap-2.5 px-4 py-1.5 text-sm text-g-muted">
        <span className="w-8 font-mono text-[11px]">c++</span> Clang 17
      </div>

      <div className="mt-auto flex items-center gap-2 px-4 py-3 text-[12px] text-g-muted">
        <span className="h-[7px] w-[7px] rounded-full bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400/70" />
        Sandbox online
      </div>

      {dialog && (
        <Dialog.Root open onOpenChange={closeDialog}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px]" />
            <Dialog.Content className="fixed left-1/2 top-[20%] z-50 w-[min(400px,92vw)] -translate-x-1/2 rounded-md border border-g-line bg-g-panel p-4 text-g-ink shadow-2xl">
              <Dialog.Title className="text-[15px] font-medium">
                {dialog.mode === "add" ? "New file" : `Rename ${dialog.path}`}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-[12px] leading-snug text-g-muted">
                Use a flat file name with letters, digits, dots, underscores, or
                hyphens. The entry file cannot be renamed or deleted.
              </Dialog.Description>
              <form onSubmit={submitDialog} className="mt-3">
                <Input
                  autoFocus
                  aria-label="File name"
                  value={fileName}
                  spellCheck={false}
                  onChange={(event) => {
                    setFileName(event.target.value);
                    setDialogError(null);
                  }}
                  className="font-mono text-[13.5px]"
                />
                {dialogError && (
                  <p role="alert" className="mt-2 text-[12px] text-rose-300">
                    {dialogError}
                  </p>
                )}
                <div className="mt-4 flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => closeDialog(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={!fileName.trim()}>
                    {dialog.mode === "add" ? "Create file" : "Rename file"}
                  </Button>
                </div>
              </form>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
