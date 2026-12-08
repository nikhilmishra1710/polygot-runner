import { useState } from "react";
import MonacoEditor from "@monaco-editor/react";
import type { ProjectFile } from "../types/project";

interface EditorProps {
  files: ProjectFile[];
  activePath: string;
  monacoLanguage: string;
  onChange: (path: string, value: string) => void;
  disabled?: boolean;
}

export default function Editor({
  files,
  activePath,
  monacoLanguage,
  onChange,
  disabled = false,
}: EditorProps) {
  const [ready, setReady] = useState(false);
  const activeFile = files.find((file) => file.path === activePath) ?? files[0];

  return (
    <div
      className="h-full w-full bg-g-bg"
      data-active-file={activeFile?.path ?? ""}
      data-editor-ready={ready ? "true" : "false"}
    >
      <MonacoEditor
        path={activeFile?.path}
        language={monacoLanguage}
        value={activeFile?.contents ?? ""}
        onChange={(value) => onChange(activeFile?.path ?? "", value || "")}
        onMount={(editor) => {
          requestAnimationFrame(() => {
            const node = editor.getDomNode();
            if (node) node.dataset.editorReady = "true";
            setReady(true);
          });
        }}
        theme="vs-dark"
        options={{
          minimap: { enabled: false },
          fontSize: 13.5,
          lineHeight: 25,
          fontFamily: "'JetBrains Mono', ui-monospace, Consolas, monospace",
          padding: { top: 12 },
          readOnly: disabled,
          smoothScrolling: true,
          cursorBlinking: "smooth",
          renderLineHighlight: "none",
          overviewRulerLanes: 0,
          hideCursorInOverviewRuler: true,
          scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
        }}
      />
    </div>
  );
}
