/**
 * Job <-> Drive linking routes without a Google connection. These exercise the
 * validation / not-connected paths only; no Google API calls are made.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

const FOLDER_ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456";
const SHEET_ID = "1ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210";

function jsonReq(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("Job Drive-linking routes (no Google connection)", () => {
  beforeEach(async () => {
    // Credentials present so the failure is NOT_CONNECTED (409), not NOT_CONFIGURED (400).
    process.env.GOOGLE_CLIENT_ID = "test-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
    const { prisma } = await import("@/lib/prisma");
    const { clearGoogleConnection } = await import("../../helpers/google");
    await prisma.syncRun.deleteMany();
    await prisma.application.deleteMany();
    await prisma.candidate.deleteMany();
    await prisma.scoringCriteria.deleteMany();
    await prisma.job.deleteMany();
    await prisma.orgSettings.deleteMany();
    await clearGoogleConnection();
  });

  afterAll(() => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });

  describe("POST /api/jobs/[id]/link-drive", () => {
    it("returns 409 GOOGLE_NOT_CONNECTED when Google is not connected", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Link me", status: "OPEN" } });
      const { POST } = await import("@/app/api/jobs/[id]/link-drive/route");
      const res = await POST(
        jsonReq(`http://localhost/api/jobs/${job.id}/link-drive`, "POST", {
          driveFolderId: `https://drive.google.com/drive/folders/${FOLDER_ID}`,
        }),
        ctx(job.id)
      );
      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.error.code).toBe("GOOGLE_NOT_CONNECTED");
      expect(json.error.details.reason).toBe("NOT_CONNECTED");
      // Nothing persisted on failure.
      const stored = await prisma.job.findUnique({ where: { id: job.id } });
      expect(stored?.driveFolderId).toBeNull();
    });

    it("returns 422 when no folder id is given and the job is not yet linked", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Unlinked", status: "OPEN" } });
      const { POST } = await import("@/app/api/jobs/[id]/link-drive/route");
      const res = await POST(jsonReq(`http://localhost/api/jobs/${job.id}/link-drive`, "POST", {}), ctx(job.id));
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    });

    it("returns 422 for an unparseable folder reference", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Bad ref", status: "OPEN" } });
      const { POST } = await import("@/app/api/jobs/[id]/link-drive/route");
      const res = await POST(
        jsonReq(`http://localhost/api/jobs/${job.id}/link-drive`, "POST", { driveFolderId: "https://example.com/nothing" }),
        ctx(job.id)
      );
      expect(res.status).toBe(422);
    });

    it("returns 404 for an unknown job", async () => {
      const { POST } = await import("@/app/api/jobs/[id]/link-drive/route");
      const res = await POST(
        jsonReq(`http://localhost/api/jobs/nope/link-drive`, "POST", { driveFolderId: FOLDER_ID }),
        ctx("nope")
      );
      expect(res.status).toBe(404);
    });
  });

  describe("GET /api/jobs/[id]/sheet-tabs", () => {
    it("returns 400 SHEET_NOT_CONFIGURED when the job has no tracker sheet and no override", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "No sheet", status: "OPEN" } });
      const { GET } = await import("@/app/api/jobs/[id]/sheet-tabs/route");
      const res = await GET(new NextRequest(`http://localhost/api/jobs/${job.id}/sheet-tabs`), ctx(job.id));
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("SHEET_NOT_CONFIGURED");
    });

    it("returns 409 GOOGLE_NOT_CONNECTED when a sheet is configured but Google is not connected", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Sheet", status: "OPEN", trackerSheetId: SHEET_ID } });
      const { GET } = await import("@/app/api/jobs/[id]/sheet-tabs/route");
      const res = await GET(new NextRequest(`http://localhost/api/jobs/${job.id}/sheet-tabs`), ctx(job.id));
      expect(res.status).toBe(409);
      expect((await res.json()).error.code).toBe("GOOGLE_NOT_CONNECTED");
    });

    it("accepts a ?sheetId= URL override (still 409 without a connection, not 400)", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Override", status: "OPEN" } });
      const { GET } = await import("@/app/api/jobs/[id]/sheet-tabs/route");
      const url = `http://localhost/api/jobs/${job.id}/sheet-tabs?sheetId=${encodeURIComponent(
        `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=0`
      )}`;
      const res = await GET(new NextRequest(url), ctx(job.id));
      expect(res.status).toBe(409);
    });
  });

  describe("PUT /api/jobs/[id] (Drive/sheet fields)", () => {
    it("rejects duplicate tab names with 422", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Tabs", status: "OPEN" } });
      const { PUT } = await import("@/app/api/jobs/[id]/route");
      const res = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}`, "PUT", { masterTabName: "Sheet1", statusTabName: "Sheet1" }),
        ctx(job.id)
      );
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    });

    it("rejects a tab name that collides with the stored responsesTabName", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({
        data: { title: "Tabs", status: "OPEN", responsesTabName: "Form Responses 1" },
      });
      const { PUT } = await import("@/app/api/jobs/[id]/route");
      const res = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}`, "PUT", { masterTabName: "Form Responses 1" }),
        ctx(job.id)
      );
      expect(res.status).toBe(422);
    });

    it("stores the bare id from a Sheets URL and distinct tab names", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Sheet URL", status: "OPEN" } });
      const { PUT } = await import("@/app/api/jobs/[id]/route");
      const res = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}`, "PUT", {
          trackerSheetId: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=123`,
          masterTabName: "Candidates",
          statusTabName: "Status",
          responsesTabName: "Form Responses 1",
        }),
        ctx(job.id)
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.trackerSheetId).toBe(SHEET_ID);
      const stored = await prisma.job.findUnique({ where: { id: job.id } });
      expect(stored?.trackerSheetId).toBe(SHEET_ID);
      expect(stored?.masterTabName).toBe("Candidates");
      expect(stored?.statusTabName).toBe("Status");
    });
  });

  describe("GET /api/jobs/[id]", () => {
    it("returns driveLinks, syncReady and lastSyncSummary from the last run", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({
        data: {
          title: "Ready",
          status: "OPEN",
          driveFolderId: "f1",
          resumesFolderId: "r1",
          submissionsFolderId: "s1",
          feedbacksFolderId: "b1",
          jdDocId: "d1",
          trackerSheetId: "sh1",
          masterTabName: "Candidates",
          statusTabName: "Status",
        },
      });
      const run = await prisma.syncRun.create({
        data: {
          jobId: job.id,
          status: "COMPLETED",
          report: JSON.stringify({ pulledCreated: 1, pulledUpdated: 2, pushed: 3, conflicts: 0, archived: 0, errors: [] }),
          finishedAt: new Date(),
        },
      });
      await prisma.job.update({ where: { id: job.id }, data: { lastSyncRunId: run.id, lastSyncAt: new Date() } });

      const { GET } = await import("@/app/api/jobs/[id]/route");
      const res = await GET(new NextRequest(`http://localhost/api/jobs/${job.id}`), ctx(job.id));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.syncReady).toBe(true);
      expect(json.data.driveLinks.folder).toEqual({ id: "f1", webViewLink: "https://drive.google.com/drive/folders/f1" });
      expect(json.data.driveLinks.jd.webViewLink).toBe("https://docs.google.com/document/d/d1/edit");
      expect(json.data.driveLinks.sheet.id).toBe("sh1");
      expect(json.data.lastSyncSummary).toEqual({
        pulledCreated: 1,
        pulledUpdated: 2,
        pushed: 3,
        conflicts: 0,
        archived: 0,
        errors: 0,
      });
    });

    it("excludes archived applications from _count", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Counts", status: "OPEN" } });
      const c1 = await prisma.candidate.create({ data: { firstName: "A", lastName: "B", email: "a@x.com" } });
      const c2 = await prisma.candidate.create({ data: { firstName: "C", lastName: "D", email: "c@x.com" } });
      await prisma.application.createMany({
        data: [
          { jobId: job.id, candidateId: c1.id, stage: "NEW" },
          { jobId: job.id, candidateId: c2.id, stage: "NEW", archivedAt: new Date(), archivedReason: "MANUAL" },
        ],
      });
      const { GET } = await import("@/app/api/jobs/[id]/route");
      const json = await (await GET(new NextRequest(`http://localhost/api/jobs/${job.id}`), ctx(job.id))).json();
      expect(json.data._count.applications).toBe(1);
      expect(json.data._count.byStage.NEW).toBe(1);
      expect(json.data.syncReady).toBe(false);
      expect(json.data.lastSyncSummary).toBeNull();
    });
  });

  describe("POST /api/jobs/from-drive", () => {
    it("returns 422 when hiringRootFolderId is not configured", async () => {
      const { POST } = await import("@/app/api/jobs/from-drive/route");
      const res = await POST(jsonReq("http://localhost/api/jobs/from-drive", "POST", { driveFolderId: FOLDER_ID }));
      expect(res.status).toBe(422);
      expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    });

    it("returns 409 CONFLICT when a job already references the folder", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.orgSettings.create({ data: { id: "singleton", hiringRootFolderId: "root-1" } });
      await prisma.job.create({ data: { title: "Existing", status: "OPEN", driveFolderId: FOLDER_ID } });
      const { POST } = await import("@/app/api/jobs/from-drive/route");
      const res = await POST(jsonReq("http://localhost/api/jobs/from-drive", "POST", { driveFolderId: FOLDER_ID }));
      expect(res.status).toBe(409);
      expect((await res.json()).error.code).toBe("CONFLICT");
    });

    it("returns 409 GOOGLE_NOT_CONNECTED without a connection and creates no job", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.orgSettings.create({ data: { id: "singleton", hiringRootFolderId: "root-1" } });
      const { POST } = await import("@/app/api/jobs/from-drive/route");
      const res = await POST(jsonReq("http://localhost/api/jobs/from-drive", "POST", { driveFolderId: FOLDER_ID }));
      expect(res.status).toBe(409);
      expect((await res.json()).error.code).toBe("GOOGLE_NOT_CONNECTED");
      expect(await prisma.job.count()).toBe(0);
    });

    it("returns 422 for a missing driveFolderId", async () => {
      const { POST } = await import("@/app/api/jobs/from-drive/route");
      const res = await POST(jsonReq("http://localhost/api/jobs/from-drive", "POST", { title: "x" }));
      expect(res.status).toBe(422);
    });
  });
});
