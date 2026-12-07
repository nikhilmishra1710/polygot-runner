import { useState, useCallback, useEffect, useMemo } from "react";
import { Group, Panel, Separator as PanelSeparator } from "react-resizable-panels";
import { useExecution } from "../hooks/useExecution";
import { useAuth } from "../hooks/useAuth";
import { useNavigate } from "react-router-dom";
import { type Language, SUPPORTED_LANGUAGES } from "../types/language";
import { type RunLimits, DEFAULT_RUN_LIMITS } from "../types/limits";
import Header from "../components/Header";
import LanguageRail from "../components/LanguageRail";
import Editor from "../components/Editor";
import OutputPanel, { type ConsoleTab } from "../components/OutputPanel";
import StatusBar from "../components/StatusBar";
import CommandPalette, { type PaletteAction } from "../components/CommandPalette";

export default function IDE() {
  const [selectedLanguage, setSelectedLanguage] = useState<Language>(
    SUPPORTED_LANGUAGES[0],
  );
  const [code, setCode] = useState(selectedLanguage.starter_boilerplate);
  const [stdin, setStdin] = useState("");
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>("output");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [runLimits, setRunLimits] = useState<RunLimits>({
    ...DEFAULT_RUN_LIMITS,
  });

  const { status, stdout, stderr, run, cancel, clear } = useExecution();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const running = status === "RUNNING";

  const handleLanguageChange = useCallback((lang: Language) => {
    setSelectedLanguage(lang);
    setCode(lang.starter_boilerplate);
  }, []);

  const handleRun = useCallback(() => {
    if (running) return;
    setConsoleTab("output");
    run(code, selectedLanguage, runLimits, stdin);
  }, [running, run, code, selectedLanguage, runLimits, stdin]);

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
              languages={SUPPORTED_LANGUAGES}
              selectedLanguage={selectedLanguage}
              onLanguageChange={handleLanguageChange}
              disabled={running}
            />
          </Panel>
          <PanelSeparator className="w-[3px] bg-g-line transition-colors hover:bg-accent" />
          <Panel defaultSize={500} minSize={300}>
            <Editor
              code={code}
              monacoLanguage={selectedLanguage.monacoLanguage}
              onChange={setCode}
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