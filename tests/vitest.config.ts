import { defineConfig } from "vitest/config";
import { fileURLToPath } from "url";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    // setupFiles paths are resolved from the project root when running with
    // --config; use absolute paths to avoid ambiguity.
    setupFiles: [path.resolve(__dirname, "setup.ts")],
    globals: true,
    // Exclude Playwright E2E specs — those run via `pnpm playwright test`
    exclude: ["**/e2e/**", "**/node_modules/**"],
    // Run test files sequentially to avoid SQLite concurrent-write locking
    pool: "forks",
    poolOptions: {
      forks: {
        singleFork: true,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "../src"),
    },
  },
});
