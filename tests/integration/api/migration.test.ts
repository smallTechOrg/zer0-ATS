/**
 * Phase 4 migration test.
 *
 * Builds a fresh SQLite DB at the Phase 1–3 schema (init migration), seeds
 * legacy rows, applies the Phase 4 and Phase 5 migrations in order, then reads
 * the result back via the current Prisma client and asserts every data-migration rule from
 * spec/architecture.md → "Migration notes".
 *
 * Uses its own temp DB (not the shared prisma/test.db from tests/setup.ts).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { PrismaClient } from "@prisma/client";

const REPO_ROOT = "/Users/sai/Workspace/Code/Zer0-ATS";
const INIT_SQL = path.join(REPO_ROOT, "prisma/migrations/20260822105133_init/migration.sql");
const PHASE4_SQL = path.join(
  REPO_ROOT,
  "prisma/migrations/20260907130224_phase4_process_alignment/migration.sql",
);
const PHASE5_SQL = path.join(REPO_ROOT, "prisma/migrations/20260908150541_phase5_drive_sync/migration.sql");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zer0-ats-migration-"));
const dbPath = path.join(tmpDir, "migration.db");
const dbUrl = `file:${dbPath}`;

const SEED_SQL = `
INSERT INTO "Job" ("id", "title", "description", "status", "createdAt", "updatedAt")
VALUES ('job1', 'Legacy Job', 'desc', 'OPEN', '2026-01-01 10:00:00', '2026-01-01 10:00:00');

INSERT INTO "Candidate" ("id", "firstName", "lastName", "email", "createdAt", "updatedAt")
VALUES ('cand1', 'Mixed', 'Case', 'Mixed.Case@Example.com ', '2026-01-01 10:00:00', '2026-01-01 10:00:00');

INSERT INTO "Candidate" ("id", "firstName", "lastName", "email", "createdAt", "updatedAt")
VALUES ('cand2', 'Second', 'Person', 'second@example.com', '2026-01-01 10:00:00', '2026-01-01 10:00:00');

INSERT INTO "Application" ("id", "candidateId", "jobId", "stage", "formToken", "manualScore", "createdAt", "updatedAt")
VALUES ('app1', 'cand1', 'job1', 'APPLIED', 'token-1', 7, '2026-02-03 04:05:06', '2026-02-03 04:05:06');

INSERT INTO "Application" ("id", "candidateId", "jobId", "stage", "formToken", "createdAt", "updatedAt")
VALUES ('app2', 'cand2', 'job1', 'SCREENING', 'token-2', '2026-02-04 04:05:06', '2026-02-04 04:05:06');

INSERT INTO "StageHistory" ("id", "applicationId", "fromStage", "toStage", "changedAt")
VALUES ('sh1', 'app1', NULL, 'APPLIED', '2026-02-03 04:05:06');

INSERT INTO "StageHistory" ("id", "applicationId", "fromStage", "toStage", "changedAt")
VALUES ('sh2', 'app2', 'APPLIED', 'SCREENING', '2026-02-05 04:05:06');

INSERT INTO "EmailLog" ("id", "applicationId", "type", "subject", "status", "sentAt")
VALUES ('el1', 'app1', 'APPLICATION_RECEIVED', 'Thanks for applying', 'SENT', '2026-02-03 04:05:07');

INSERT INTO "EmailTemplate" ("id", "type", "name", "subject", "body", "createdAt", "updatedAt")
VALUES ('et1', 'APPLICATION_RECEIVED', 'Legacy template', 'Subject', 'Body', '2026-01-01 10:00:00', '2026-01-01 10:00:00');
`;

function dbExecute(sqlFile: string) {
  execFileSync(
    "pnpm",
    ["prisma", "db", "execute", "--url", dbUrl, "--file", sqlFile],
    { cwd: REPO_ROOT, stdio: "pipe", env: { ...process.env, DATABASE_URL: dbUrl } },
  );
}

let prisma: PrismaClient;

beforeAll(() => {
  dbExecute(INIT_SQL);

  const seedFile = path.join(tmpDir, "seed.sql");
  fs.writeFileSync(seedFile, SEED_SQL);
  dbExecute(seedFile);

  dbExecute(PHASE4_SQL);
  dbExecute(PHASE5_SQL);

  prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
});

afterAll(async () => {
  await prisma?.$disconnect();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("Phase 4 + 5 migrations (init → phase4_process_alignment → phase5_drive_sync)", () => {
  it("renames legacy stages APPLIED → NEW and SCREENING → FORM_FILLED", async () => {
    const app1 = await prisma.application.findUniqueOrThrow({ where: { id: "app1" } });
    const app2 = await prisma.application.findUniqueOrThrow({ where: { id: "app2" } });
    expect(app1.stage).toBe("NEW");
    expect(app2.stage).toBe("FORM_FILLED");
  });

  it("renames stages inside StageHistory (fromStage and toStage)", async () => {
    const sh1 = await prisma.stageHistory.findUniqueOrThrow({ where: { id: "sh1" } });
    const sh2 = await prisma.stageHistory.findUniqueOrThrow({ where: { id: "sh2" } });
    expect(sh1.toStage).toBe("NEW");
    expect(sh1.fromStage).toBeNull();
    expect(sh2.fromStage).toBe("NEW");
    expect(sh2.toStage).toBe("FORM_FILLED");
  });

  it("maps EmailLog type APPLICATION_RECEIVED → SCREENING", async () => {
    const log = await prisma.emailLog.findUniqueOrThrow({ where: { id: "el1" } });
    expect(log.type).toBe("SCREENING");
  });

  it("backfills Application.appliedAt from createdAt", async () => {
    const apps = await prisma.application.findMany({ orderBy: { id: "asc" } });
    expect(apps).toHaveLength(2);
    for (const app of apps) {
      expect(app.appliedAt.getTime()).toBe(app.createdAt.getTime());
    }
    expect(apps[0].createdAt.toISOString()).toBe("2026-02-03T04:05:06.000Z");
  });

  it("wipes legacy EmailTemplate rows (re-seeded with Phase 4 templates)", async () => {
    expect(await prisma.emailTemplate.count()).toBe(0);
  });

  it("normalises Candidate.email to lower-case and trimmed", async () => {
    const cand = await prisma.candidate.findUniqueOrThrow({ where: { id: "cand1" } });
    expect(cand.email).toBe("mixed.case@example.com");
    const byEmail = await prisma.candidate.findUnique({
      where: { email: "mixed.case@example.com" },
    });
    expect(byEmail?.id).toBe("cand1");
  });

  it("creates the InterviewFeedback and SyncRun tables and defaults new columns", async () => {
    expect(await prisma.interviewFeedback.count()).toBe(0);
    expect(await prisma.syncRun.count()).toBe(0);

    const app1 = await prisma.application.findUniqueOrThrow({ where: { id: "app1" } });
    expect(app1.hiringDecision).toBe("PENDING");
    expect(app1.screeningSentAt).toBeNull();
    // formToken / manualScore are gone from the client type and the table.
    expect("formToken" in app1).toBe(false);
    expect("manualScore" in app1).toBe(false);

    const settingsCols = await prisma.$queryRawUnsafe<{ name: string }[]>(
      `PRAGMA table_info("Application")`,
    );
    const names = settingsCols.map((c) => c.name);
    expect(names).not.toContain("formToken");
    expect(names).not.toContain("manualScore");
    expect(names).toContain("appliedAt");
  });

  it("drops the native screening-form tables and rebuilds FormResponse", async () => {
    const tables = await prisma.$queryRawUnsafe<{ name: string }[]>(
      `SELECT name FROM sqlite_master WHERE type = 'table'`,
    );
    const names = tables.map((t) => t.name);
    expect(names).not.toContain("ScreeningForm");
    expect(names).not.toContain("FormQuestion");
    expect(names).toContain("FormResponse");
    expect(names).toContain("InterviewFeedback");
    expect(names).toContain("SyncRun");
    expect(names).toContain("SyncSnapshot");
    expect(names).toContain("SyncConflict");
    expect(await prisma.formResponse.count()).toBe(0);
  });
});
