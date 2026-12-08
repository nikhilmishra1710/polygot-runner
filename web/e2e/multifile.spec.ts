import { test, expect, type Page } from "@playwright/test";
import { selectFile, setMonacoValue } from "./support/editor";

const API_BASE = "http://localhost:8080";
const WEB_BASE = "http://localhost:5173";

async function signupAndLogin(page: Page) {
  const uniqueUser = `multi_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  await page.context().request.post(`${API_BASE}/v1/signup`, {
    data: { userName: uniqueUser, password: "password123" },
  });
  await page.context().request.post(`${API_BASE}/v1/login`, {
    data: { userName: uniqueUser, password: "password123" },
  });
  await page.goto(`${WEB_BASE}/ide`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Polyglot Runtime")).toBeVisible();
}

async function addFile(page: Page, path: string) {
  await page.getByRole("button", { name: "Add file" }).click();
  await page.getByRole("textbox", { name: "File name" }).fill(path);
  await page.getByRole("button", { name: "Create file" }).click();
  await expect(page.locator(`[data-file-path="${path}"]`)).toBeVisible();
}

test.describe("Multi-file projects", () => {
  test("runs a Python project with an imported module", async ({ page }) => {
    await signupAndLogin(page);

    await addFile(page, "helper.py");
    await setMonacoValue(page, 'def greeting():\n    return "Hello from helper"\n');

    await selectFile(page, "main.py");
    await setMonacoValue(
      page,
      'from helper import greeting\nprint(greeting())\nprint("Hello from main")',
    );

    await page.getByRole("button", { name: "Run" }).dispatchEvent("click");

    await expect(
      page.locator("pre", { hasText: "Hello from helper" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      page.locator("pre", { hasText: "Hello from main" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  });

  test("links a C++ header and multiple translation units", async ({ page }) => {
    await signupAndLogin(page);

    await page.getByRole("button", { name: "C++" }).click();

    await addFile(page, "file1.h");
    await setMonacoValue(page, "void hello();\n");

    await addFile(page, "file1.cpp");
    await setMonacoValue(
      page,
      '#include <iostream>\n#include "file1.h"\n\nvoid hello() {\n    std::cout << "Hello from file1" << std::endl;\n}\n',
    );

    await selectFile(page, "main.cpp");
    await setMonacoValue(
      page,
      '#include <iostream>\n#include "file1.h"\n\nint main() {\n    std::cout << "Hello from main" << std::endl;\n    hello();\n    return 0;\n}\n',
    );

    await page.getByRole("button", { name: "Run" }).dispatchEvent("click");

    await expect(
      page.locator("pre", { hasText: "Hello from main" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      page.locator("pre", { hasText: "Hello from file1" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  });

  test("re-runs every saved file and stdin from history", async ({ page }) => {
    await signupAndLogin(page);

    await addFile(page, "helper.py");
    await setMonacoValue(page, 'value = "restored helper"\n');

    await selectFile(page, "main.py");
    await setMonacoValue(
      page,
      'from helper import value\nname = input("Name: ")\nprint(f"{value} for {name}")',
    );

    await page.getByRole("tab", { name: "Input" }).click();
    await page.getByRole("textbox", { name: "Standard input" }).fill("Ada\n");
    await page.getByRole("button", { name: "Run" }).dispatchEvent("click");

    await expect(
      page.locator("pre", { hasText: "restored helper for Ada" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "History" }).click();
    await page.getByRole("row").filter({ hasText: /python/i }).first().click();
    await expect(page.getByText("helper.py")).toBeVisible();
    await page.getByRole("button", { name: "Re-run" }).click();

    await expect(page).toHaveURL(/\/ide$/);
    await expect(page.locator('[data-file-path="helper.py"]')).toBeVisible();
    await expect(page.locator('[data-file-path="main.py"]')).toHaveAttribute(
      "aria-current",
      "page",
    );
    await page.getByRole("tab", { name: "Input" }).click();
    await expect(
      page.getByRole("textbox", { name: "Standard input" }),
    ).toHaveValue("Ada\n");

    await page.getByRole("button", { name: "Run" }).dispatchEvent("click");
    await expect(
      page.locator("pre", { hasText: "restored helper for Ada" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  });
});
