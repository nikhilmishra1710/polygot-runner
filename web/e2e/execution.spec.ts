import { test, expect } from "@playwright/test";
import { setMonacoValue } from "./support/editor";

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
    await setMonacoValue(
      page,
      'import sys\nprint("Hello to stdout")\nprint("Error to stderr", file=sys.stderr)',
    );

    await page.getByRole("button", { name: "Run" }).dispatchEvent("click");

    await expect(page.getByText("Running", { exact: true })).toBeVisible();

    const outputText = page.locator("pre", { hasText: "Hello to stdout" });
    const errorText = page.locator("pre", { hasText: "Error to stderr" });

    await expect(outputText).toBeVisible({ timeout: 10000 });
    await expect(errorText).toBeVisible({ timeout: 10000 });

    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  });

  test("sends static stdin to the running process", async ({ page }) => {
    await setMonacoValue(
      page,
      'name = input("Name: ")\nprint(f"Hello, {name}!")',
    );

    await page.getByRole("tab", { name: "Input" }).click();
    await page.getByRole("textbox", { name: "Standard input" }).fill("Ada\n");
    await page.getByRole("button", { name: "Run" }).dispatchEvent("click");

    await expect(page.getByText("Running", { exact: true })).toBeVisible();
    await expect(
      page.locator("pre", { hasText: "Hello, Ada!" }),
    ).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  });

  test("cancels a running execution successfully", async ({ page }) => {
    await setMonacoValue(
      page,
      "import time\nwhile True:\n  time.sleep(0.1)",
    );

    await page.getByRole("button", { name: "Run" }).dispatchEvent("click");
    await expect(page.getByText("Running", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Cancel" }).dispatchEvent("click");

    await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  });
});
