import { test, expect, type APIRequestContext } from "@playwright/test";

const API_BASE = "http://localhost:8080";
const WEB_BASE = "http://localhost:5173";

async function signupAndLogin(request: APIRequestContext): Promise<string> {
  const uniqueUser = `hist_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

  const signup = await request.post(`${API_BASE}/v1/signup`, {
    data: { userName: uniqueUser, password: "password123" },
  });
  expect(signup.ok()).toBeTruthy();

  const login = await request.post(`${API_BASE}/v1/login`, {
    data: { userName: uniqueUser, password: "password123" },
  });
  expect(login.ok()).toBeTruthy();

  return uniqueUser;
}

function isListRequest(url: string): boolean {
  const parsed = new URL(url);
  return parsed.pathname === "/v1/executions";
}

function isDetailRequest(url: string, id: string): boolean {
  const parsed = new URL(url);
  return parsed.pathname === `/v1/executions/${id}`;
}

test.describe("Execution history persistence", () => {
  test("persists a completed run and serves correct data after reload and detail view", async ({
    page,
    context,
  }) => {
    await signupAndLogin(context.request);

    await page.goto(`${WEB_BASE}/ide`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".monaco-editor")).toContainText(
      "Hello from runner",
      { timeout: 15000 },
    );

    await page.getByRole("button", { name: "Run" }).click();
    await expect(page.getByText("Completed", { exact: true })).toBeVisible({
      timeout: 15000,
    });

    // Navigate to history and capture the list API response.
    const [listResponse] = await Promise.all([
      page.waitForResponse(
        (r) => isListRequest(r.url()) && r.request().method() === "GET",
      ),
      page.getByRole("button", { name: "History" }).click(),
    ]);
    expect(listResponse.ok()).toBeTruthy();

    const listBody = await listResponse.json();
    expect(Array.isArray(listBody.exec)).toBeTruthy();
    expect(listBody.exec.length).toBeGreaterThanOrEqual(1);

    const item = listBody.exec[0];
    expect(typeof item.id).toBe("string");
    expect(item.id.length).toBeGreaterThan(0);
    expect(item.state).toBe("COMPLETED");
    expect(item.language).toBe("python");
    expect(Number.isNaN(Date.parse(item.createdAt))).toBe(false);
    expect(typeof item.durationMs).toBe("number");
    expect(typeof item.memoryBytes).toBe("number");

    // The DOM renders the same execution (language cell is CSS-capitalised,
    // so match the underlying lowercase text case-insensitively).
    const row = page.getByRole("row").filter({ hasText: /python/i });
    await expect(row).toBeVisible();
    await expect(row).toContainText("OK");

    // Reload: the list API must be hit again and return the same execution.
    const [reloadResponse] = await Promise.all([
      page.waitForResponse(
        (r) => isListRequest(r.url()) && r.request().method() === "GET",
      ),
      page.reload(),
    ]);
    expect(reloadResponse.ok()).toBeTruthy();

    const reloadBody = await reloadResponse.json();
    const persisted = reloadBody.exec.find(
      (e: { id: string }) => e.id === item.id,
    );
    expect(persisted).toBeTruthy();
    expect(persisted.state).toBe("COMPLETED");
    expect(persisted.language).toBe("python");

    await expect(
      page.getByRole("row").filter({ hasText: /python/i }),
    ).toBeVisible();

    // Open the detail view and capture the detail API response.
    const [detailResponse] = await Promise.all([
      page.waitForResponse(
        (r) => isDetailRequest(r.url(), item.id) && r.request().method() === "GET",
      ),
      page.getByRole("row").filter({ hasText: /python/i }).click(),
    ]);
    expect(detailResponse.ok()).toBeTruthy();

    const detail = await detailResponse.json();
    expect(detail.id).toBe(item.id);
    expect(detail.state).toBe("COMPLETED");
    expect(detail.language).toBe("python");
    expect(Number.isNaN(Date.parse(detail.createdAt))).toBe(false);
    expect(Array.isArray(detail.request.files)).toBeTruthy();
    expect(detail.request.files.length).toBe(1);

    const decodedSource = Buffer.from(
      detail.request.files[0].contents,
      "base64",
    ).toString("utf-8");
    expect(decodedSource).toContain("Hello from runner");

    expect(detail.result).toBeTruthy();
    expect(detail.result.exit_code).toBe(0);
    expect(typeof detail.result.duration_ms).toBe("number");
    expect(typeof detail.result.memory_bytes).toBe("number");

    // Detail page UI reflects the same data.
    await expect(page).toHaveURL(new RegExp(`/history/${item.id}$`));
    await expect(page.locator("pre", { hasText: "Hello from runner" }).first()).toBeVisible();

    await page.getByRole("tab", { name: "Metadata" }).click();
    await expect(page.getByText("Exit Code:")).toBeVisible();
    await expect(page.getByText("COMPLETED").first()).toBeVisible();
  });

  test("navigates back to the IDE from history", async ({ page, context }) => {
    await signupAndLogin(context.request);

    await page.goto(`${WEB_BASE}/history`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Back to IDE" }).click();

    await expect(page).toHaveURL(/\/ide$/);
  });

  test("shows the empty state for a user with no executions", async ({
    page,
    context,
  }) => {
    await signupAndLogin(context.request);

    const [listResponse] = await Promise.all([
      page.waitForResponse(
        (r) => isListRequest(r.url()) && r.request().method() === "GET",
      ),
      page.goto(`${WEB_BASE}/history`),
    ]);
    expect(listResponse.ok()).toBeTruthy();

    const body = await listResponse.json();
    expect(Array.isArray(body.exec)).toBeTruthy();
    expect(body.exec.length).toBe(0);

    await expect(page.getByText("No executions yet")).toBeVisible();
  });
});
