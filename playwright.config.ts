import { defineConfig } from "@playwright/test";

/**
 * Playwright config — E2E smoke against a dev server the human starts first:
 *   pnpm dev            (http://localhost:3100)
 *   pnpm playwright test
 * No webServer auto-start on purpose (the server is owned by the operator).
 */
export default defineConfig({
  testDir: "tests/integration/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3100",
    headless: true,
    trace: "retain-on-failure",
  },
});
