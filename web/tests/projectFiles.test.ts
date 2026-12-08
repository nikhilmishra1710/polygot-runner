import { describe, expect, it } from "vitest";
import { SUPPORTED_LANGUAGES } from "../src/types/language";
import {
  MAX_PROJECT_FILE_BYTES,
  addProjectFile,
  createProject,
  deleteProjectFile,
  normalizeProjectPath,
  projectFromPreload,
  renameProjectFile,
  updateProjectFileContents,
  validateProjectFiles,
} from "../src/lib/projectFiles";

const python = SUPPORTED_LANGUAGES.find((language) => language.id === "python")!;

describe("project file helpers", () => {
  it("creates a project with the language entry file", () => {
    const project = createProject(python);
    expect(project.entryPath).toBe("main.py");
    expect(project.activePath).toBe("main.py");
    expect(project.files).toEqual([
      { path: "main.py", contents: python.starter_boilerplate },
    ]);
  });

  it("adds, selects, renames, and deletes flat files", () => {
    const project = createProject(python);

    const added = addProjectFile(project, "helper.py", "def helper():\n  pass\n");
    expect(added.error).toBeUndefined();
    expect(added.project?.activePath).toBe("helper.py");
    expect(added.project?.files.map((file) => file.path)).toEqual([
      "main.py",
      "helper.py",
    ]);

    const renamed = renameProjectFile(added.project!, "helper.py", "utils.py");
    expect(renamed.project?.activePath).toBe("utils.py");
    expect(renamed.project?.files.map((file) => file.path)).toEqual([
      "main.py",
      "utils.py",
    ]);

    const deleted = deleteProjectFile(renamed.project!, "utils.py");
    expect(deleted.project?.activePath).toBe("main.py");
    expect(deleted.project?.files).toHaveLength(1);
  });

  it("protects the entry file", () => {
    const project = createProject(python);
    expect(renameProjectFile(project, "main.py", "app.py").error).toContain(
      "cannot be renamed",
    );
    expect(deleteProjectFile(project, "main.py").error).toContain(
      "cannot be deleted",
    );
  });

  it("rejects invalid, duplicate, and oversized files", () => {
    const project = createProject(python);
    expect(normalizeProjectPath("nested/main.py")).toBeNull();
    expect(normalizeProjectPath("../main.py")).toBeNull();
    expect(normalizeProjectPath("bad name.py")).toBeNull();
    expect(addProjectFile(project, "main.py").error).toContain("already exists");
    expect(
      addProjectFile(project, "large.py", "x".repeat(MAX_PROJECT_FILE_BYTES + 1))
        .error,
    ).toContain("too large");
  });

  it("validates the total source size", () => {
    const files = [
      { path: "main.py", contents: "x".repeat(MAX_PROJECT_FILE_BYTES) },
      { path: "a.py", contents: "x".repeat(MAX_PROJECT_FILE_BYTES) },
      { path: "b.py", contents: "x".repeat(MAX_PROJECT_FILE_BYTES) },
      { path: "c.py", contents: "x".repeat(MAX_PROJECT_FILE_BYTES) },
      { path: "d.py", contents: "x" },
    ];
    expect(validateProjectFiles(files)).toContain("Total source is too large");
  });

  it("updates contents without changing file identity", () => {
    const project = createProject(python);
    const updated = updateProjectFileContents(project, "main.py", "print(2)");
    expect(updated.files[0]).toEqual({
      path: "main.py",
      contents: "print(2)",
    });
    expect(project.files[0].contents).toBe(python.starter_boilerplate);
  });

  it("restores every preloaded file and injects a missing entry file", () => {
    const loaded = projectFromPreload(SUPPORTED_LANGUAGES, {
      preloadLanguage: "python",
      preloadFiles: [
        { path: "helper.py", contents: "print('helper')" },
        { path: "extra.py", contents: "" },
      ],
    });
    expect(loaded?.language.id).toBe("python");
    expect(loaded?.project.entryPath).toBe("main.py");
    expect(loaded?.project.files.map((file) => file.path)).toEqual([
      "main.py",
      "extra.py",
      "helper.py",
    ]);
  });
});
