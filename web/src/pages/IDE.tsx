import { useState, useCallback, useEffect, useMemo } from "react";
import { Group, Panel, Separator as PanelSeparator } from "react-resizable-panels";
import { useExecution } from "../hooks/useExecution";
import { useAuth } from "../hooks/useAuth";
import { useLocation, useNavigate } from "react-router-dom";
import { type Language, SUPPORTED_LANGUAGES } from "../types/language";
import { type IdePreloadState, type Project } from "../types/project";
import {
  addProjectFile,
  createProject,
  deleteProjectFile,
  projectFromPreload,
  renameProjectFile,
  selectProjectFile,
  updateProjectFileContents,
  validateProjectFiles,
} from "../lib/projectFiles";
import { type RunLimits, DEFAULT_RUN_LIMITS } from "../types/limits";
import Header from "../components/Header";
import LanguageRail from "../components/LanguageRail";
import Editor from "../components/Editor";
import OutputPanel, { type ConsoleTab } from "../components/OutputPanel";
import StatusBar from "../components/StatusBar";
import CommandPalette, { type PaletteAction } from "../components/CommandPalette";

export default function IDE() {
  const location = useLocation();
  const preload = (location.state as IdePreloadState | null) ?? {};
  const [project, setProject] = useState<Project>(() => {
    const loaded = projectFromPreload(SUPPORTED_LANGUAGES, preload);
    if (loaded) return loaded.project;
    const language =
      SUPPORTED_LANGUAGES.find((lang) => lang.id === preload.preloadLanguage) ??
      SUPPORTED_LANGUAGES[0];
    return createProject(language);
  });
  const [stdin, setStdin] = useState(() => preload.preloadStdin ?? "");
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>("output");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [runLimits, setRunLimits] = useState<RunLimits>({
    ...DEFAULT_RUN_LIMITS,
  });

  const selectedLanguage = useMemo(
    () =>
      SUPPORTED_LANGUAGES.find((lang) => lang.id === project.languageId) ??
      SUPPORTED_LANGUAGES[0],
    [project.languageId],
  );
  const { status, stdout, stderr, run, cancel, clear } = useExecution();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const running = status === "RUNNING";

  const handleLanguageChange = useCallback((lang: Language) => {
    setProject(createProject(lang));
    setProjectError(null);
  }, []);

  const handleSelectFile = useCallback((path: string) => {
    setProject((current) => selectProjectFile(current, path));
  }, []);

  const handleEditorChange = useCallback((path: string, value: string) => {
    setProject((current) => updateProjectFileContents(current, path, value));
    setProjectError(null);
  }, []);

  const handleAddFile = useCallback(
    (path: string): string | null => {
      const result = addProjectFile(project, path);
      if (!result.project) return result.error ?? "Unable to add file";
      setProject(result.project);
      setProjectError(null);
      return null;
    },
    [project],
  );

  const handleRenameFile = useCallback(
    (path: string, newPath: string): string | null => {
      const result = renameProjectFile(project, path, newPath);
      if (!result.project) return result.error ?? "Unable to rename file";
      setProject(result.project);
      setProjectError(null);
      return null;
    },
    [project],
  );

  const handleDeleteFile = useCallback(
    (path: string): string | null => {
      const result = deleteProjectFile(project, path);
      if (!result.project) {
        const message = result.error ?? "Unable to delete file";
        setProjectError(message);
        return message;
      }
      setProject(result.project);
      setProjectError(null);
      return null;
    },
    [project],
  );

  const handleRun = useCallback(() => {
    if (running) return;
    setConsoleTab("output");
    const validationError = validateProjectFiles(project.files);
    if (validationError) {
      setProjectError(validationError);
      return;
    }
    setProjectError(null);
    run(project.files, selectedLanguage, runLimits, stdin);
  }, [running, run, project.files, selectedLanguage, runLimits, stdin]);

  const handleHistory = useCallback(() => {
    navigate("/history");
  }, [navigate]);

  // ⌘K / Ctrl-K toggles the palette; ⌘↵ / Ctrl-↵ runs the code
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (mod && e.key === "Enter") {
        e.preventDefault();
        handleRun();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleRun]);

  const actions = useMemo<PaletteAction[]>(() => {
    const list: PaletteAction[] = [
      { id: "run", label: "Run code", hint: "⌘↵", run: handleRun },
      { id: "history", label: "View execution history", hint: "⌘H", run: handleHistory },
    ];
    if (running) {
      list.push({ id: "cancel", label: "Cancel execution", run: cancel });
    }
    list.push({ id: "clear", label: "Clear console", run: clear });
    for (const lang of SUPPORTED_LANGUAGES) {
      list.push({
        id: `lang-${lang.id}`,
        label: `Switch to ${lang.name}`,
        run: () => handleLanguageChange(lang),
      });
    }
    list.push({ id: "logout", label: "Sign out", run: () => void logout() });
    return list;
  }, [handleRun, handleHistory, running, cancel, clear, handleLanguageChange, logout]);

  return (
    <div className="flex h-screen flex-col bg-g-bg font-sans text-g-ink">
      <Header
        languages={SUPPORTED_LANGUAGES}
        selectedLanguage={selectedLanguage}
        onLanguageChange={handleLanguageChange}
        status={status}
        onRun={handleRun}
        onCancel={cancel}
        onOpenPalette={() => setPaletteOpen(true)}
        limits={runLimits}
        onLimitsChange={setRunLimits}
      />

      <div className="flex flex-1 overflow-hidden">
        <Group className="h-full">
          <Panel defaultSize={220} minSize={180} maxSize={320}>
            <LanguageRail
              files={project.files}
              entryPath={project.entryPath}
              activePath={project.activePath}
              onSelectFile={handleSelectFile}
              onAddFile={handleAddFile}
              onRenameFile={handleRenameFile}
              onDeleteFile={handleDeleteFile}
              error={projectError}
              disabled={running}
            />
          </Panel>
          <PanelSeparator className="w-[3px] bg-g-line transition-colors hover:bg-accent" />
          <Panel defaultSize={500} minSize={300}>
            <Editor
              files={project.files}
              activePath={project.activePath}
              monacoLanguage={selectedLanguage.monacoLanguage}
              onChange={handleEditorChange}
              disabled={running}
            />
          </Panel>
          <PanelSeparator className="w-[3px] bg-g-line transition-colors hover:bg-accent" />
          <Panel defaultSize={380} minSize={240}>
            <OutputPanel
              stdout={stdout}
              stderr={stderr}
              status={status}
              stdin={stdin}
              activeTab={consoleTab}
              onTabChange={setConsoleTab}
              onStdinChange={setStdin}
              onClear={clear}
            />
          </Panel>
        </Group>
      </div>

      <StatusBar status={status} languageName={selectedLanguage.name} />

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        actions={actions}
      />
    </div>
  );
}
