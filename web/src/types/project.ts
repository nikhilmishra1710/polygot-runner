import type { Language } from "./language";

export interface ProjectFile {
  path: string;
  contents: string;
}

export interface Project {
  languageId: string;
  entryPath: string;
  files: ProjectFile[];
  activePath: string;
}

export interface IdePreloadState {
  preloadFiles?: ProjectFile[];
  preloadLanguage?: string;
  preloadStdin?: string;
}

export function entryPathForLanguage(language: Language): string {
  return language.fileName;
}
