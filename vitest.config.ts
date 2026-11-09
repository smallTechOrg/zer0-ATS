import { defineConfig } from "vitest/config";
import { fileURLToPath } from "url";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: [path.resolve(__dirname, "tests/setup.ts")],
    globals: true,
    // Run test files sequentially to avoid SQLite locking / shared DB conflicts
    fileParallelism: false,
    // Exclude Playwright E2E tests from vitest run
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/*.spec.ts",
    ],
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});
