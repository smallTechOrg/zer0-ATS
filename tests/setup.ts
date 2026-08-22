/**
 * Global test setup — runs before every test file.
 *
 * Sets all required environment variables before any module is imported,
 * so that config.ts and other modules that read process.env at load time
 * see valid values.
 */
import { beforeAll } from "vitest";
import { execSync } from "child_process";

// ── Required env vars ─────────────────────────────────────────────────────────

process.env.DATABASE_PROVIDER = "sqlite";
process.env.DATABASE_URL = "file:./test.db";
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
// NODE_ENV is typically set by the test runner itself

// ── Database setup ────────────────────────────────────────────────────────────

beforeAll(async () => {
  const repoRoot = "/Users/sai/Workspace/Code/Zer0-ATS";
  const env = {
    ...process.env,
    DATABASE_PROVIDER: "sqlite",
    DATABASE_URL: "file:./test.db",
  };

  try {
    execSync("pnpm prisma migrate deploy", {
      cwd: repoRoot,
      env,
      stdio: "pipe",
    });
  } catch {
    // Fallback: push schema directly
    try {
      execSync("pnpm prisma db push --skip-generate --force-reset", {
        cwd: repoRoot,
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
    datasources: { db: { url: "file:./test.db" } },
  });
  try {
    await prisma.emailLog.deleteMany();
    await prisma.stageHistory.deleteMany();
    await prisma.formResponse.deleteMany();
    await prisma.applicationScore.deleteMany();
    await prisma.application.deleteMany();
    await prisma.candidateProfile.deleteMany();
    await prisma.candidate.deleteMany();
    await prisma.scoringCriteria.deleteMany();
    await prisma.formQuestion.deleteMany();
    await prisma.screeningForm.deleteMany();
    await prisma.job.deleteMany();
    await prisma.emailTemplate.deleteMany();
    await prisma.orgSettings.deleteMany();
  } finally {
    await prisma.$disconnect();
  }
}
