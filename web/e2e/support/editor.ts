import { expect, type Page } from "@playwright/test";

type MonacoModel = {
  getValue: () => string;
  setValue: (value: string) => void;
  uri: { path: string };
};

type MonacoEditorInstance = {
  getModel: () => MonacoModel | null;
};

type MonacoWindow = Window & {
  monaco?: {
    editor: {
      getModels: () => MonacoModel[];
      getEditors?: () => MonacoEditorInstance[];
    };
  };
};

export function editorLocator(page: Page) {
  return page.locator(".monaco-editor");
}

export async function waitForEditor(page: Page) {
  const editor = editorLocator(page);
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-active-file]")).toHaveAttribute(
    "data-editor-ready",
    "true",
    { timeout: 30_000 },
  );
  return editor;
}

export async function selectFile(page: Page, path: string) {
  await waitForEditor(page);
  await page.locator(`[data-file-path="${path}"]`).click();
  await expect(page.locator("[data-active-file]")).toHaveAttribute(
    "data-active-file",
    path,
  );
  await page.waitForFunction((expected) => {
    const monaco = (window as unknown as MonacoWindow).monaco;
    const model = monaco?.editor.getEditors?.()[0]?.getModel();
    return model?.uri.path.replace(/^\/+/, "") === expected;
  }, path);
}

export async function setMonacoValue(page: Page, source: string) {
  await waitForEditor(page);

  await page.waitForFunction(() => {
    const monaco = (window as unknown as MonacoWindow).monaco;
    const activeModel = monaco?.editor.getEditors?.()[0]?.getModel();
    const expected = document
      .querySelector("[data-active-file]")
      ?.getAttribute("data-active-file");
    return activeModel && activeModel.uri.path.replace(/^\/+/, "") === expected
      ? true
      : false;
  });

  await page.evaluate((value) => {
    const monaco = (window as unknown as MonacoWindow).monaco;
    const activeModel = monaco?.editor.getEditors?.()[0]?.getModel();
    const model = activeModel ?? monaco?.editor.getModels()[0];
    if (!model) throw new Error("Monaco model not available");
    model.setValue(value);
  }, source);

  await page.waitForFunction((expected) => {
    const monaco = (window as unknown as MonacoWindow).monaco;
    const activeModel = monaco?.editor.getEditors?.()[0]?.getModel();
    const model = activeModel ?? monaco?.editor.getModels()[0];
    return model?.getValue() === expected;
  }, source);

  // Let React commit Monaco's onChange state before the caller clicks Run.
  await page.waitForTimeout(100);
}
