import { describe, it, expect, vi, beforeEach } from "vitest";

// ── mocks ────────────────────────────────────────────────────────────────────
vi.mock("@/lib/google/drive", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/google/drive")>();
  return { ...actual, exportDocText: vi.fn() };
});

vi.mock("@/lib/ai/parse-feedback-doc", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/ai/parse-feedback-doc")>();
  return { ...actual, parseFeedbackDoc: vi.fn() };
});

import { prisma } from "@/lib/prisma";
import { exportDocText } from "@/lib/google/drive";
import { parseFeedbackDoc } from "@/lib/ai/parse-feedback-doc";
import { emptySyncReport } from "@/types/prisma-json";
import { createContext, newWorkItem, type ReadData, type SyncJobInfo } from "@/lib/google/sync/context";
import { pullDocs, syncJdDoc } from "@/lib/google/sync/pull";

function job(overrides: Partial<SyncJobInfo> = {}): SyncJobInfo {
  return {
    id: "job-1",
    title: "AI Engineer",
    status: "OPEN",
    trackerSheetId: "sheet-1",
    masterTabName: "Candidate master",
    statusTabName: "Status tracker",
    responsesTabName: null,
    resumesFolderId: "folder-resumes",
    submissionsFolderId: "folder-submissions",
    feedbacksFolderId: "folder-feedbacks",
    timezone: "Asia/Kolkata",
    appUrl: "http://localhost:3100",
    ...overrides,
  };
}

async function makeApp(email: string, jobId: string) {
  const candidate = await prisma.candidate.create({
    data: { firstName: "Ananya", lastName: "Sharma", email },
  });
  const app = await prisma.application.create({
    data: { candidateId: candidate.id, jobId, stage: "NEW" },
    include: { candidate: { include: { profile: true } }, score: true, formResponse: true, syncSnapshot: true, feedbacks: true },
  });
  return app;
}

describe("aiEnabled sync option", () => {
  it("createContext() defaults aiEnabled to false when omitted", () => {
    const ctx = createContext({
      job: job(),
      clock: new Date(),
      dryRun: true,
      trigger: "MANUAL",
      syncRunId: "run-1",
      report: emptySyncReport({ jobId: "job-1", syncRunId: "run-1", dryRun: true, trigger: "MANUAL", startedAt: new Date().toISOString() }),
      counter: { calls: 0 },
    });
    expect(ctx.aiEnabled).toBe(false);
  });

  it("parseFeedbackForItem (via pullDocs) skips AI parsing and records a docs error when aiEnabled is false", async () => {
    vi.clearAllMocks();
    const jdJob = await prisma.job.create({ data: { title: "AI Engineer" } });
    const email = "ananya.aidisabled@example.com";
    const app = await makeApp(email, jdJob.id);

    vi.mocked(exportDocText).mockResolvedValue("Great candidate, strong communication skills.");

    const ctx = createContext({
      job: job({ id: jdJob.id }),
      clock: new Date(),
      dryRun: false,
      trigger: "MANUAL",
      syncRunId: "run-2",
      report: emptySyncReport({ jobId: jdJob.id, syncRunId: "run-2", dryRun: false, trigger: "MANUAL", startedAt: new Date().toISOString() }),
      counter: { calls: 0 },
      aiEnabled: false,
    });
    expect(ctx.aiEnabled).toBe(false);

    const item = newWorkItem(email, "EXISTING", app);
    ctx.items = [item];
    ctx.data = {
      master: {} as ReadData["master"],
      status: {} as ReadData["status"],
      responses: null,
      resumeFiles: [],
      submissionDocs: [],
      feedbackDocs: [
        {
          id: "feedback-doc-1",
          name: "Ananya Sharma - Feedback",
          mimeType: "application/vnd.google-apps.document",
          modifiedTime: new Date().toISOString(),
          webViewLink: "https://docs.google.com/document/d/feedback-doc-1/edit",
        },
      ],
    };

    await pullDocs(ctx);

    // exportDocText was called to read the doc, but the AI parser never ran.
    expect(exportDocText).toHaveBeenCalledWith("feedback-doc-1");
    expect(parseFeedbackDoc).not.toHaveBeenCalled();
    expect(ctx.aiCalls.feedback).toBe(0);
    expect(ctx.report.errors).toContainEqual(
      expect.objectContaining({ phase: "docs", message: expect.stringContaining("AI is disabled for this sync") }),
    );
  });
});

describe("syncJdDoc", () => {
  function ctxFor(jobId: string, dryRun = false) {
    return createContext({
      job: job({ id: jobId }),
      clock: new Date(),
      dryRun,
      trigger: "MANUAL",
      syncRunId: "run-jd",
      report: emptySyncReport({ jobId, syncRunId: "run-jd", dryRun, trigger: "MANUAL", startedAt: new Date().toISOString() }),
      counter: { calls: 0 },
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("is a no-op when the job has no jdDocId", async () => {
    const j = await prisma.job.create({ data: { title: "No JD Doc", description: "original" } });
    const ctx = ctxFor(j.id);
    await syncJdDoc(ctx);
    expect(exportDocText).not.toHaveBeenCalled();
    const reloaded = await prisma.job.findUnique({ where: { id: j.id } });
    expect(reloaded?.description).toBe("original");
    expect(ctx.report.errors).toEqual([]);
  });

  it("overwrites Job.description when the exported text differs from the stored value", async () => {
    const j = await prisma.job.create({ data: { title: "Has JD Doc", description: "stale description", jdDocId: "doc-jd-1" } });
    vi.mocked(exportDocText).mockResolvedValue("Fresh JD text from the doc.");
    const ctx = ctxFor(j.id);
    await syncJdDoc(ctx);
    const reloaded = await prisma.job.findUnique({ where: { id: j.id } });
    expect(reloaded?.description).toBe("Fresh JD text from the doc.");
  });

  it("is idempotent: no DB write when the exported text equals the stored description", async () => {
    const j = await prisma.job.create({ data: { title: "Idempotent JD", description: "Same text.", jdDocId: "doc-jd-2" } });
    vi.mocked(exportDocText).mockResolvedValue("Same text.");
    const updateSpy = vi.spyOn(prisma.job, "update");
    const ctx = ctxFor(j.id);
    await syncJdDoc(ctx);
    expect(updateSpy).not.toHaveBeenCalled();
    updateSpy.mockRestore();
  });

  it("does not throw when exportDocText fails, and records a docs error instead", async () => {
    const j = await prisma.job.create({ data: { title: "Failing JD", description: "kept", jdDocId: "doc-jd-3" } });
    vi.mocked(exportDocText).mockRejectedValue(new Error("Drive export failed"));
    const ctx = ctxFor(j.id);
    await expect(syncJdDoc(ctx)).resolves.toBeUndefined();
    const reloaded = await prisma.job.findUnique({ where: { id: j.id } });
    expect(reloaded?.description).toBe("kept");
    expect(ctx.report.errors).toContainEqual(
      expect.objectContaining({ phase: "docs", message: expect.stringContaining("Could not read the JD doc") }),
    );
  });

  it("skips entirely on a dry run", async () => {
    const j = await prisma.job.create({ data: { title: "Dry Run JD", description: "unchanged", jdDocId: "doc-jd-4" } });
    const ctx = ctxFor(j.id, true);
    await syncJdDoc(ctx);
    expect(exportDocText).not.toHaveBeenCalled();
    const reloaded = await prisma.job.findUnique({ where: { id: j.id } });
    expect(reloaded?.description).toBe("unchanged");
  });
});
