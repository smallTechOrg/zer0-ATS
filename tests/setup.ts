/**
 * Global test setup — runs before every test file.
 *
 * Sets all required environment variables before any module is imported,
 * so that config.ts and other modules that read process.env at load time
 * see valid values.
 *
 * Uses an absolute path for DATABASE_URL so both the Prisma CLI and the
 * Prisma Client runtime resolve to the same SQLite file.
 */
import { beforeAll } from "vitest";
import { execSync } from "child_process";
import path from "path";

const REPO_ROOT = "/Users/sai/Workspace/Code/Zer0-ATS";
// Absolute path so both CLI (resolves relative to schema.prisma dir) and
// runtime client (resolves relative to cwd) point to the same file.
const TEST_DB_PATH = path.resolve(REPO_ROOT, "prisma/test.db");
const TEST_DB_URL = `file:${TEST_DB_PATH}`;

// ── Required env vars ─────────────────────────────────────────────────────────

process.env.DATABASE_PROVIDER = "sqlite";
process.env.DATABASE_URL = TEST_DB_URL;
process.env.ADMIN_PASSWORD = "test-admin-password";
process.env.SESSION_SECRET = "test-session-secret-that-is-at-least-32-chars";
process.env.OPENAI_BASE_URL = "https://api.openai.com/v1";
process.env.OPENAI_API_KEY = "sk-test-placeholder-key";
process.env.OPENAI_MODEL = "gpt-4o-mini";
process.env.GEMINI_MODEL = "gemini-1.5-flash";
process.env.STORAGE_TYPE = "local";
process.env.UPLOAD_DIR = "./uploads";
process.env.INTERNAL_SECRET = "test-internal-secret";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3100";

// @prisma/client loads the real .env on its first import (its own dotenv
// step, independent of Vite/Vitest), which would otherwise leak a
// developer's real Google OAuth credentials into "not configured" test
// cases. dotenv never overrides a key already present in process.env — even
// an empty string — so setting these (not deleting them) locks them off.
// Tests that need Google configured set a non-empty value themselves.
process.env.GOOGLE_CLIENT_ID = "";
process.env.GOOGLE_CLIENT_SECRET = "";

// ── Database setup ────────────────────────────────────────────────────────────

beforeAll(async () => {
  const env = {
    ...process.env,
    DATABASE_PROVIDER: "sqlite",
    DATABASE_URL: TEST_DB_URL,
  };

  try {
    execSync("pnpm prisma migrate deploy", {
      cwd: REPO_ROOT,
      env,
      stdio: "pipe",
    });
  } catch {
    // Fallback: push schema directly
    try {
      execSync("pnpm prisma db push --skip-generate --accept-data-loss", {
        cwd: REPO_ROOT,
        env,
        stdio: "pipe",
      });
    } catch (pushErr) {
      console.warn("DB setup warning:", String(pushErr).slice(0, 200));
    }
  }

  await cleanDatabase();
});

async function cleanDatabase() {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({
    datasources: { db: { url: TEST_DB_URL } },
  });
  try {
    // Children before parents (FK order).
    await prisma.syncConflict.deleteMany();
    await prisma.syncSnapshot.deleteMany();
    await prisma.syncRun.deleteMany();
    await prisma.emailLog.deleteMany();
    await prisma.stageHistory.deleteMany();
    await prisma.interviewFeedback.deleteMany();
    await prisma.formResponse.deleteMany();
    await prisma.applicationScore.deleteMany();
    await prisma.application.deleteMany();
    await prisma.candidateProfile.deleteMany();
    await prisma.candidate.deleteMany();
    await prisma.scoringCriteria.deleteMany();
    await prisma.job.deleteMany();
    await prisma.emailTemplate.deleteMany();
    await prisma.orgSettings.deleteMany();
  } finally {
    await prisma.$disconnect();
  }
}
