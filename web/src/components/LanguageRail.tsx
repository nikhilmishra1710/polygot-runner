import { type Language } from "../types/language";
import { cn } from "./ui/cn";

interface LanguageRailProps {
  languages: Language[];
  selectedLanguage: Language;
  onLanguageChange: (language: Language) => void;
  disabled?: boolean;
}

function tagFor(monacoLanguage: string): string {
  if (monacoLanguage === "python") return "py";
  if (monacoLanguage === "cpp") return "c++";
  return monacoLanguage.slice(0, 2);
}

export default function LanguageRail({
  languages,
  selectedLanguage,
  onLanguageChange,
  disabled = false,
}: LanguageRailProps) {
  return (
    <div className="flex h-full flex-col overflow-auto bg-g-bg">
      <div className="px-4 pb-2 pt-3 text-[13px] font-medium text-g-muted">Files</div>
      {languages.map((lang) => {
        const active = lang.id === selectedLanguage.id;
        return (
          <button
            key={lang.id}
            type="button"
            disabled={disabled}
            onClick={() => onLanguageChange(lang)}
            className={cn(
              "flex items-center gap-2.5 border-l-2 border-transparent px-4 py-2 text-left text-sm transition-colors disabled:opacity-50",
              active
                ? "border-accent bg-g-panel text-g-ink"
                : "text-g-muted hover:text-g-ink",
            )}
          >
            <span className="w-8 font-mono text-[11px] text-g-muted">{tagFor(lang.monacoLanguage)}</span>
            {lang.name}
            <span className="ml-auto font-mono text-[11px] text-g-muted">{lang.fileName}</span>
          </button>
        );
      })}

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
    </div>
  );
}