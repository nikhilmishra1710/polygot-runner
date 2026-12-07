import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";

const monacoGlobal = globalThis as typeof globalThis & {
  MonacoEnvironment: monaco.Environment;
  monaco: typeof monaco;
};

monacoGlobal.MonacoEnvironment = {
  globalAPI: true,
  getWorker() {
    return new EditorWorker();
  },
};

monacoGlobal.monaco = monaco;

loader.config({ monaco });
