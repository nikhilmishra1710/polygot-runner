import { expect, type Page } from "@playwright/test";

type MonacoModel = {
  getValue: () => string;
  setValue: (value: string) => void;
};

type MonacoWindow = Window & {
  monaco?: {
    editor: {
      getModels: () => MonacoModel[];
    };
  };
};

export function editorLocator(page: Page) {
  return page.locator(".monaco-editor");
}

export async function waitForEditor(page: Page) {
  const editor = editorLocator(page);
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await expect(editor).toHaveAttribute("data-editor-ready", "true", {
    timeout: 30_000,
  });
  return editor;
}

export async function setMonacoValue(page: Page, source: string) {
  await waitForEditor(page);

  await page.waitForFunction(() => {
    const monaco = (window as unknown as MonacoWindow).monaco;
    return monaco?.editor.getModels().length ? true : false;
  });

  await page.evaluate((value) => {
    const monaco = (window as unknown as MonacoWindow).monaco;
    const model = monaco?.editor.getModels()[0];
    if (!model) throw new Error("Monaco model not available");
    model.setValue(value);
  }, source);

  await page.waitForFunction((expected) => {
    const monaco = (window as unknown as MonacoWindow).monaco;
    return monaco?.editor.getModels()[0]?.getValue() === expected;
  }, source);

  // Let React commit Monaco's onChange state before the caller clicks Run.
  await page.waitForTimeout(100);
}
