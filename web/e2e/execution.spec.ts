import { test, expect } from "@playwright/test";

const starter_boilerplate = "Hello from runner";

test.describe("Polyglot Runtime E2E", () => {
  test.beforeEach(async ({ page, context }) => {
    const uniqueUser = `testuser_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    await context.request.post("http://localhost:8080/v1/signup", {
      data: { userName: uniqueUser, password: "password123" },
    });

    await context.request.post("http://localhost:8080/v1/login", {
      data: { userName: uniqueUser, password: "password123" },
    });

    await page.goto("http://localhost:5173/ide", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Polyglot Runtime")).toBeVisible();
  });

  test("executes python code and streams output from rust backend", async ({
    page,
  }) => {
    await expect(page.locator(".monaco-editor")).toContainText(
      starter_boilerplate,
      { timeout: 15000 },
    );

    await page.locator(".monaco-editor").click();

    await page.keyboard.press("End");
    await page.keyboard.press("Shift+Home");
    await page.keyboard.press("Backspace");

    await page.keyboard.insertText(
      'import sys\nprint("Hello to stdout")\nprint("Error to stderr", file=sys.stderr)',
    );

    await expect(page.locator(".monaco-editor")).toContainText(
      "Hello to stdout",
    );

    await page.getByRole("button", { name: "Run" }).click();

    await expect(page.getByText("Running", { exact: true })).toBeVisible();

    const outputText = page.locator("pre", { hasText: "Hello to stdout" });
    const errorText = page.locator("pre", { hasText: "Error to stderr" });

    await expect(outputText).toBeVisible({ timeout: 10000 });
    await expect(errorText).toBeVisible({ timeout: 10000 });

    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  });

  test("cancels a running execution successfully", async ({ page }) => {
    await expect(page.locator(".monaco-editor")).toContainText(
      starter_boilerplate,
    );

    await page.locator(".monaco-editor").click();

    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");

    await page.keyboard.insertText(
      "import time\nwhile True:\n  time.sleep(0.1)",
    );

    await expect(page.locator(".monaco-editor")).toContainText("while True:");

    await page.getByRole("button", { name: "Run" }).click();
    await expect(page.getByText("Running", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Cancel" }).click();

    await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  });
});
