/**
 * E2E smoke test — Playwright against live dev server on port 3100.
 * 
 * Prerequisite: pnpm dev must be running before executing this test.
 * Run: pnpm playwright test tests/integration/e2e/smoke.spec.ts
 * 
 * This is a Phase 1 stretch goal; unit + integration tests are the hard gate.
 */
import { test, expect } from "@playwright/test";

const BASE_URL = "http://localhost:3100";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? "change-me";

test.describe("Smoke: Phase 1 admin journey", () => {
  test("Login page renders", async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);
    await expect(page.locator("h1, h2")).toContainText(/sign in|log in|zer0/i);
  });

  test("Login with correct password redirects to dashboard", async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);
    // Fill in the password form
    const passwordInput = page.locator('input[type="password"]');
    await passwordInput.fill(ADMIN_PASSWORD);
    await page.locator('button[type="submit"]').click();
    // Should redirect away from /login
    await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 5000 });
  });

  test("Jobs page shows New Job button", async ({ page }) => {
    // Login first
    await page.goto(`${BASE_URL}/login`);
    const passwordInput = page.locator('input[type="password"]');
    await passwordInput.fill(ADMIN_PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 5000 });

    await page.goto(`${BASE_URL}/jobs`);
    await expect(page.locator("text=New Job")).toBeVisible({ timeout: 5000 });
  });

  test("Stub pages show 'Coming in Phase 2' label", async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);
    await page.locator('input[type="password"]').fill(ADMIN_PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 5000 });

    await page.goto(`${BASE_URL}/pipeline`);
    await expect(page.locator("text=Coming in Phase 2")).toBeVisible({ timeout: 5000 });

    await page.goto(`${BASE_URL}/settings`);
    await expect(page.locator("text=Coming in Phase 2")).toBeVisible({ timeout: 5000 });
  });
});
