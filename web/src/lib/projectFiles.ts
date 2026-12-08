import type { Language } from "../types/language";
import type { Project, ProjectFile } from "../types/project";
import { entryPathForLanguage } from "../types/project";

export const MAX_PROJECT_FILES = 32;
export const MAX_PROJECT_FILE_BYTES = 256 * 1024;
export const MAX_PROJECT_TOTAL_BYTES = 1024 * 1024;

const encoder = new TextEncoder();
const FLAT_PATH_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface ProjectChange {
  project?: Project;
  error?: string;
}

export function utf8ByteLength(value: string): number {
  return encoder.encode(value).length;
}

export function createProject(language: Language): Project {
  const entryPath = entryPathForLanguage(language);
  return {
    languageId: language.id,
    entryPath,
    files: [
      { path: entryPath, contents: language.starter_boilerplate },
    ],
    activePath: entryPath,
  };
}

export function normalizeProjectPath(input: string): string | null {
  const path = input.trim();
  if (!path) return null;
  if (path !== input) return null;
  if (path.includes("/") || path.includes("\\")) return null;
  if (path === "." || path.includes("..")) return null;
  if (path.includes("\0")) return null;
  if (!FLAT_PATH_RE.test(path)) return null;
  return path;
}

export function validateProjectFiles(files: ProjectFile[]): string | null {
  if (files.length > MAX_PROJECT_FILES) {
    return `Too many files: ${files.length} (max ${MAX_PROJECT_FILES})`;
  }
  const seen = new Set<string>();
  let total = 0;
  for (const file of files) {
    if (seen.has(file.path)) return `Duplicate file path: ${file.path}`;
    seen.add(file.path);
    const size = utf8ByteLength(file.contents);
    if (size > MAX_PROJECT_FILE_BYTES) {
      return `File ${file.path} is too large: ${size} bytes (max ${MAX_PROJECT_FILE_BYTES})`;
    }
    total += size;
  }
  if (total > MAX_PROJECT_TOTAL_BYTES) {
    return `Total source is too large: ${total} bytes (max ${MAX_PROJECT_TOTAL_BYTES})`;
  }
  return null;
}

function sortFiles(files: ProjectFile[], entryPath: string): ProjectFile[] {
  return [...files].sort((a, b) => {
    if (a.path === entryPath) return -1;
    if (b.path === entryPath) return 1;
    return a.path.localeCompare(b.path);
  });
}

export function updateProjectFileContents(
  project: Project,
  path: string,
  contents: string,
): Project {
  return {
    ...project,
    files: project.files.map((file) =>
      file.path === path ? { ...file, contents } : file,
    ),
  };
}

export function selectProjectFile(project: Project, path: string): Project {
  if (!project.files.some((file) => file.path === path)) return project;
  return { ...project, activePath: path };
}

export function addProjectFile(
  project: Project,
  rawPath: string,
  contents = "",
): ProjectChange {
  const path = normalizeProjectPath(rawPath);
  if (!path) return { error: "Use a flat file name: letters, digits, ., _, or -" };
  if (project.files.some((file) => file.path === path)) {
    return { error: `File already exists: ${path}` };
  }
  const files = sortFiles(
    [...project.files, { path, contents }],
    project.entryPath,
  );
  const error = validateProjectFiles(files);
  if (error) return { error };
  return { project: { ...project, files, activePath: path } };
}

export function renameProjectFile(
  project: Project,
  oldPath: string,
  rawNewPath: string,
): ProjectChange {
  if (oldPath === project.entryPath) {
    return { error: `The entry file ${project.entryPath} cannot be renamed` };
  }
  const newPath = normalizeProjectPath(rawNewPath);
  if (!newPath) return { error: "Use a flat file name: letters, digits, ., _, or -" };
  if (newPath === oldPath) return { project };
  if (project.files.some((file) => file.path === newPath)) {
    return { error: `File already exists: ${newPath}` };
  }
  const files = sortFiles(
    project.files.map((file) =>
      file.path === oldPath ? { ...file, path: newPath } : file,
    ),
    project.entryPath,
  );
  const error = validateProjectFiles(files);
  if (error) return { error };
  return {
    project: {
      ...project,
      files,
      activePath: project.activePath === oldPath ? newPath : project.activePath,
    },
  };
}

export function deleteProjectFile(project: Project, path: string): ProjectChange {
  if (path === project.entryPath) {
    return { error: `The entry file ${project.entryPath} cannot be deleted` };
  }
  const files = project.files.filter((file) => file.path !== path);
  if (files.length === project.files.length) return { project };
  const error = validateProjectFiles(files);
  if (error) return { error };
  return {
    project: {
      ...project,
      files,
      activePath: project.activePath === path ? project.entryPath : project.activePath,
    },
  };
}

export function projectFromPreload(
  languages: Language[],
  preload: { preloadFiles?: ProjectFile[]; preloadLanguage?: string },
): { language: Language; project: Project } | null {
  const files = preload.preloadFiles ?? [];
  if (files.length === 0) return null;
  const language =
    languages.find((lang) => lang.id === preload.preloadLanguage) ?? languages[0];
  const entryPath = entryPathForLanguage(language);
  const hasEntry = files.some((file) => file.path === entryPath);
  const normalizedFiles = hasEntry
    ? files
    : [{ path: entryPath, contents: language.starter_boilerplate }, ...files];
  const sorted = sortFiles(normalizedFiles, entryPath);
  return {
    language,
    project: {
      languageId: language.id,
      entryPath,
      files: sorted,
      activePath: sorted[0]?.path ?? entryPath,
    },
  };
}
