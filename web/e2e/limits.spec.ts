import { test, expect } from "@playwright/test";

const API_BASE = "http://localhost:8080";
const WEB_BASE = "http://localhost:5173";

test.describe("Per-request resource limits", () => {
  test.beforeEach(async ({ page, context }) => {
    const uniqueUser = `limits_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    await context.request.post(`${API_BASE}/v1/signup`, {
      data: { userName: uniqueUser, password: "password123" },
    });
    await context.request.post(`${API_BASE}/v1/login`, {
      data: { userName: uniqueUser, password: "password123" },
    });

    await page.goto(`${WEB_BASE}/ide`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".monaco-editor")).toContainText(
      "Hello from runner",
      { timeout: 15000 },
    );
  });

  test("applies a per-request wall-time limit and reports a timeout", async ({
    page,
  }) => {
    // Defaults are visible as values rather than placeholder text.
    await page.getByRole("button", { name: "Limits", exact: true }).click();
    await expect(page.getByLabel("Wall time (s)")).toHaveValue("5");
    await expect(page.getByLabel("CPU time (s)")).toHaveValue("5");
    await expect(page.getByLabel("Memory (MB)")).toHaveValue("96");
    await expect(page.getByLabel("Processes (pids)")).toHaveValue("32");
    await expect(page.getByLabel("File size (MB)")).toHaveValue("10");

    // Request a 1s wall-time limit.
    await page.getByLabel("Wall time (s)").fill("1");
    await page.getByRole("button", { name: "Close limits" }).click();

    // Replace the editor contents with an infinite loop. Setting the Monaco
    // model directly is browser-agnostic (WebKit reports a mac platform, which
    // breaks Ctrl+A select-all).
    await page.evaluate((source) => {
      const monaco = (
        window as unknown as {
          monaco?: {
            editor: {
              getModels: () => Array<{ setValue: (value: string) => void }>;
            };
          };
        }
      ).monaco;
      const model = monaco?.editor.getModels()[0];
      if (!model) throw new Error("Monaco model not available");
      model.setValue(source);
    }, "while True:\n  pass");

    await expect(page.locator(".monaco-editor")).toContainText("while True:");
    await expect(page.locator(".monaco-editor")).not.toContainText(
      "Hello from runner",
    );

    await page.getByRole("button", { name: "Run" }).click();

    // A 1s wall-time limit must terminate the infinite loop.
    await expect(page.getByText("Completed", { exact: true })).toBeVisible({
      timeout: 20000,
    });

    // Open the persisted execution and verify the limit was sent and enforced.
    await page.getByRole("button", { name: "History" }).click();
    const row = page.getByRole("row").filter({ hasText: /python/i });
    await expect(row).toBeVisible();

    const [detailResponse] = await Promise.all([
      page.waitForResponse((r) => {
        const path = new URL(r.url()).pathname;
        return (
          /^\/v1\/executions\/[^/]+$/.test(path) &&
          r.request().method() === "GET"
        );
      }),
      row.click(),
    ]);
    const detail = await detailResponse.json();
    expect(detail.request.limits.wall_time_ms).toBe(1000);
    expect(detail.request.limits.cpu_limit_ms).toBe(5000);
    expect(detail.request.limits.memory_limit_bytes).toBe(96 * 1024 * 1024);
    expect(detail.request.limits.pids_limit).toBe(32);
    expect(detail.request.limits.file_size_limit_bytes).toBe(10 * 1024 * 1024);
    expect(detail.result.timed_out).toBe(true);
    expect(detail.result.duration_ms).toBeLessThan(5000);

    await page.getByRole("tab", { name: "Config" }).click();
    await expect(page.getByText("Wall Time:")).toBeVisible();
    await expect(page.getByText("Wall Time:").locator("..")).toContainText(
      "1000ms",
    );

    await page.getByRole("tab", { name: "Metadata" }).click();
    await expect(page.getByText("Timed Out:").locator("..")).toContainText(
      "Yes",
    );
  });
});
