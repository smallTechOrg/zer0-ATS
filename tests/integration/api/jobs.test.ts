import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { PIPELINE_STAGES } from "@/types/prisma-json";

// Mock requireAdmin to always return an admin session for integration tests
vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

const ZERO_STAGES = Object.fromEntries(PIPELINE_STAGES.map((s) => [s, 0]));

function jsonReq(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(url, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

async function createCandidate(email: string) {
  const { prisma } = await import("@/lib/prisma");
  return prisma.candidate.create({
    data: { firstName: "Test", lastName: "Candidate", email },
  });
}

describe("Jobs API integration tests", () => {
  beforeEach(async () => {
    const { prisma } = await import("@/lib/prisma");
    await prisma.syncRun.deleteMany();
    await prisma.scoringCriteria.deleteMany();
    await prisma.application.deleteMany();
    await prisma.candidate.deleteMany();
    await prisma.job.deleteMany();
  });

  describe("POST /api/jobs", () => {
    it("creates a job + default ScoringCriteria and returns { job, driveLink: null } (201)", async () => {
      const { POST } = await import("@/app/api/jobs/route");
      const res = await POST(
        jsonReq("http://localhost/api/jobs", "POST", {
          title: "Software Engineer",
          description: "Build things",
        })
      );
      expect(res.status).toBe(201);

      const json = await res.json();
      expect(json.data.driveLink).toBeNull();
      const job = json.data.job;
      expect(job.title).toBe("Software Engineer");
      expect(job.status).toBe("OPEN");
      expect(job.screeningFormUrl).toBeNull();
      expect(job.calendlyUrl).toBeNull();
      expect(job.assignmentText).toBeNull();
      expect(job.driveFolderId).toBeNull();
      expect(job.scoringCriteria).toBeDefined();
      expect(job.scoringCriteria.skillsWeight).toBe(0.3);
      expect(job.scoringCriteria.experienceWeight).toBe(0.25);
      expect(job.scoringCriteria.educationWeight).toBe(0.2);
      expect(job.scoringCriteria.relevanceWeight).toBe(0.25);

      const { prisma } = await import("@/lib/prisma");
      const stored = await prisma.job.findUnique({
        where: { id: job.id },
        include: { scoringCriteria: true },
      });
      expect(stored?.scoringCriteria).not.toBeNull();
    });

    it("accepts the process fields; with driveFolderId it still creates the job and reports the failed Drive link", async () => {
      const { POST } = await import("@/app/api/jobs/route");
      const res = await POST(
        jsonReq("http://localhost/api/jobs", "POST", {
          title: "AI Engineer",
          screeningFormUrl: "https://forms.gle/abc123",
          calendlyUrl: "https://calendly.com/smalltech/30min",
          assignmentText: "Build a small RAG demo.",
          driveFolderId: "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456?usp=sharing",
        })
      );
      expect(res.status).toBe(201);
      const json = await res.json();
      // No Google connection in the test DB: the link attempt fails but the job is created.
      expect(json.data.driveLink).toEqual({ ok: false, error: expect.any(String) });
      expect(json.data.job.screeningFormUrl).toBe("https://forms.gle/abc123");
      expect(json.data.job.calendlyUrl).toBe("https://calendly.com/smalltech/30min");
      expect(json.data.job.assignmentText).toBe("Build a small RAG demo.");
      expect(json.data.job.driveFolderId).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456");
      expect(json.data.job.scoringCriteria).toBeDefined();

      const { prisma } = await import("@/lib/prisma");
      const stored = await prisma.job.findUnique({ where: { id: json.data.job.id } });
      expect(stored?.screeningFormUrl).toBe("https://forms.gle/abc123");
      expect(stored?.driveFolderId).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456");
      expect(stored?.resumesFolderId).toBeNull();
    });

    it("returns 422 for a driveFolderId that is neither an ID nor a Drive URL", async () => {
      const { POST } = await import("@/app/api/jobs/route");
      const res = await POST(
        jsonReq("http://localhost/api/jobs", "POST", { title: "X", driveFolderId: "https://example.com/x" })
      );
      expect(res.status).toBe(422);
      const { prisma } = await import("@/lib/prisma");
      expect(await prisma.job.count()).toBe(0);
    });

    it("returns 422 if title is missing", async () => {
      const { POST } = await import("@/app/api/jobs/route");
      const res = await POST(jsonReq("http://localhost/api/jobs", "POST", { description: "No title" }));
      expect(res.status).toBe(422);
      const json = await res.json();
      expect(json.error.code).toBe("VALIDATION_ERROR");
    });

    it("returns 422 for a title longer than 200 chars", async () => {
      const { POST } = await import("@/app/api/jobs/route");
      const res = await POST(jsonReq("http://localhost/api/jobs", "POST", { title: "x".repeat(201) }));
      expect(res.status).toBe(422);
    });

    it("returns 422 for an invalid screeningFormUrl / calendlyUrl", async () => {
      const { POST } = await import("@/app/api/jobs/route");
      const res1 = await POST(
        jsonReq("http://localhost/api/jobs", "POST", { title: "X", screeningFormUrl: "not a url" })
      );
      expect(res1.status).toBe(422);
      const res2 = await POST(
        jsonReq("http://localhost/api/jobs", "POST", { title: "X", calendlyUrl: "calendly" })
      );
      expect(res2.status).toBe(422);
    });

    it("returns 422 for malformed JSON", async () => {
      const { POST } = await import("@/app/api/jobs/route");
      const req = new NextRequest("http://localhost/api/jobs", {
        method: "POST",
        body: "{not json",
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req);
      expect(res.status).toBe(422);
    });
  });

  describe("GET /api/jobs", () => {
    it("returns { items, total } with process/Drive fields and zero-filled byStage", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.job.create({
        data: {
          title: "Test Job",
          status: "OPEN",
          screeningFormUrl: "https://forms.gle/xyz",
          scoringCriteria: { create: { requiredSkills: "[]", preferredSkills: "[]" } },
        },
      });

      const { GET } = await import("@/app/api/jobs/route");
      const res = await GET(new NextRequest("http://localhost/api/jobs"));
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(Array.isArray(json.data.items)).toBe(true);
      expect(json.data.total).toBe(1);
      const item = json.data.items[0];
      expect(item.title).toBe("Test Job");
      expect(item.screeningFormUrl).toBe("https://forms.gle/xyz");
      expect(item).toHaveProperty("calendlyUrl", null);
      expect(item).toHaveProperty("driveFolderId", null);
      expect(item).toHaveProperty("trackerSheetId", null);
      expect(item).toHaveProperty("lastSyncAt", null);
      expect(item).toHaveProperty("lastSyncRunId", null);
      expect(item).toHaveProperty("lastSyncSummary", null);
      expect(item.syncReady).toBe(false);
      expect(item._count.applications).toBe(0);
      expect(item._count.byStage).toEqual(ZERO_STAGES);
      expect(Object.keys(item._count.byStage).sort()).toEqual([...PIPELINE_STAGES].sort());
    });

    it("counts applications per stage per job", async () => {
      const { prisma } = await import("@/lib/prisma");
      const jobA = await prisma.job.create({ data: { title: "A", status: "OPEN" } });
      const jobB = await prisma.job.create({ data: { title: "B", status: "OPEN" } });
      const c1 = await createCandidate("c1@example.com");
      const c2 = await createCandidate("c2@example.com");
      const c3 = await createCandidate("c3@example.com");
      await prisma.application.createMany({
        data: [
          { jobId: jobA.id, candidateId: c1.id, stage: "NEW" },
          { jobId: jobA.id, candidateId: c2.id, stage: "NEW" },
          { jobId: jobA.id, candidateId: c3.id, stage: "SHORTLISTED" },
          { jobId: jobB.id, candidateId: c1.id, stage: "HIRED" },
        ],
      });

      const { GET } = await import("@/app/api/jobs/route");
      const json = await (await GET(new NextRequest("http://localhost/api/jobs"))).json();
      const a = json.data.items.find((j: { id: string }) => j.id === jobA.id);
      const b = json.data.items.find((j: { id: string }) => j.id === jobB.id);
      expect(a._count.applications).toBe(3);
      expect(a._count.byStage).toEqual({ ...ZERO_STAGES, NEW: 2, SHORTLISTED: 1 });
      expect(b._count.applications).toBe(1);
      expect(b._count.byStage).toEqual({ ...ZERO_STAGES, HIRED: 1 });
    });

    it("excludes archived applications from counts and reports syncReady + lastSyncSummary", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({
        data: {
          title: "Synced",
          status: "OPEN",
          driveFolderId: "f",
          resumesFolderId: "r",
          submissionsFolderId: "s",
          feedbacksFolderId: "b",
          trackerSheetId: "sh",
          masterTabName: "Candidates",
          statusTabName: "Status",
        },
      });
      const c1 = await createCandidate("live@example.com");
      const c2 = await createCandidate("gone@example.com");
      await prisma.application.createMany({
        data: [
          { jobId: job.id, candidateId: c1.id, stage: "NEW" },
          { jobId: job.id, candidateId: c2.id, stage: "NEW", archivedAt: new Date(), archivedReason: "ROW_DELETED" },
        ],
      });
      const run = await prisma.syncRun.create({
        data: {
          jobId: job.id,
          status: "COMPLETED",
          report: JSON.stringify({ pulledCreated: 5, pulledUpdated: 0, pushed: 2, conflicts: 1, archived: 1, errors: [{ m: "x" }] }),
        },
      });
      await prisma.job.update({ where: { id: job.id }, data: { lastSyncRunId: run.id, lastSyncAt: new Date() } });

      const { GET } = await import("@/app/api/jobs/route");
      const json = await (await GET(new NextRequest("http://localhost/api/jobs"))).json();
      const item = json.data.items.find((j: { id: string }) => j.id === job.id);
      expect(item._count.applications).toBe(1);
      expect(item._count.byStage.NEW).toBe(1);
      expect(item.syncReady).toBe(true);
      expect(item.lastSyncRunId).toBe(run.id);
      expect(item.lastSyncAt).not.toBeNull();
      expect(item.lastSyncSummary).toEqual({
        pulledCreated: 5,
        pulledUpdated: 0,
        pushed: 2,
        conflicts: 1,
        archived: 1,
        errors: 1,
      });
    });

    it("filters by status", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.job.createMany({
        data: [
          { title: "Open Job", status: "OPEN" },
          { title: "Closed Job", status: "CLOSED" },
        ],
      });

      const { GET } = await import("@/app/api/jobs/route");
      const json = await (await GET(new NextRequest("http://localhost/api/jobs?status=OPEN"))).json();
      expect(json.data.total).toBe(1);
      expect(json.data.items.every((j: { status: string }) => j.status === "OPEN")).toBe(true);
    });

    it("returns 422 for an unknown status filter", async () => {
      const { GET } = await import("@/app/api/jobs/route");
      const res = await GET(new NextRequest("http://localhost/api/jobs?status=BOGUS"));
      expect(res.status).toBe(422);
    });
  });

  describe("GET /api/jobs/[id]", () => {
    it("returns the job with scoringCriteria, _count.byStage, driveLinks (nulls) and no screeningForm", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({
        data: {
          title: "Test Job",
          status: "OPEN",
          scoringCriteria: { create: { requiredSkills: "[]", preferredSkills: "[]" } },
        },
      });
      const c1 = await createCandidate("c1@example.com");
      await prisma.application.create({
        data: { jobId: job.id, candidateId: c1.id, stage: "SCREENING_SENT" },
      });

      const { GET } = await import("@/app/api/jobs/[id]/route");
      const res = await GET(new NextRequest(`http://localhost/api/jobs/${job.id}`), {
        params: Promise.resolve({ id: job.id }),
      });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.id).toBe(job.id);
      expect(json.data.scoringCriteria).toBeDefined();
      expect(json.data).not.toHaveProperty("screeningForm");
      expect(json.data._count.applications).toBe(1);
      expect(json.data._count.byStage).toEqual({ ...ZERO_STAGES, SCREENING_SENT: 1 });
      expect(json.data.driveLinks).toEqual({
        folder: null,
        resumes: null,
        submissions: null,
        feedbacks: null,
        jd: null,
        sheet: null,
      });
    });

    it("builds driveLinks from stored IDs without API calls", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({
        data: {
          title: "Linked Job",
          status: "OPEN",
          driveFolderId: "folder1",
          resumesFolderId: "res1",
          jdDocId: "doc1",
          trackerSheetId: "sheet1",
        },
      });

      const { GET } = await import("@/app/api/jobs/[id]/route");
      const json = await (
        await GET(new NextRequest(`http://localhost/api/jobs/${job.id}`), {
          params: Promise.resolve({ id: job.id }),
        })
      ).json();
      expect(json.data.driveLinks).toEqual({
        folder: { id: "folder1", webViewLink: "https://drive.google.com/drive/folders/folder1" },
        resumes: { id: "res1", webViewLink: "https://drive.google.com/drive/folders/res1" },
        submissions: null,
        feedbacks: null,
        jd: { id: "doc1", webViewLink: "https://docs.google.com/document/d/doc1/edit" },
        sheet: { id: "sheet1", webViewLink: "https://docs.google.com/spreadsheets/d/sheet1/edit" },
      });
    });

    it("returns 404 for non-existent job", async () => {
      const { GET } = await import("@/app/api/jobs/[id]/route");
      const res = await GET(new NextRequest("http://localhost/api/jobs/nonexistent"), {
        params: Promise.resolve({ id: "nonexistent" }),
      });
      expect(res.status).toBe(404);
      const json = await res.json();
      expect(json.error.code).toBe("NOT_FOUND");
    });
  });

  describe("PUT /api/jobs/[id]", () => {
    it("updates title and status", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Old Title", status: "OPEN" } });

      const { PUT } = await import("@/app/api/jobs/[id]/route");
      const res = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}`, "PUT", { title: "New Title", status: "CLOSED" }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.title).toBe("New Title");
      expect(json.data.status).toBe("CLOSED");
    });

    it("sets screeningFormUrl, calendlyUrl and assignmentText, and clears them with null", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Process", status: "OPEN" } });
      const { PUT } = await import("@/app/api/jobs/[id]/route");

      const res = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}`, "PUT", {
          screeningFormUrl: "https://forms.gle/abc",
          calendlyUrl: "https://calendly.com/x/30min",
          assignmentText: "Do the thing.",
        }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.screeningFormUrl).toBe("https://forms.gle/abc");
      expect(json.data.calendlyUrl).toBe("https://calendly.com/x/30min");
      expect(json.data.assignmentText).toBe("Do the thing.");

      const stored = await prisma.job.findUnique({ where: { id: job.id } });
      expect(stored?.screeningFormUrl).toBe("https://forms.gle/abc");
      expect(stored?.assignmentText).toBe("Do the thing.");

      const res2 = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}`, "PUT", {
          screeningFormUrl: null,
          calendlyUrl: null,
          assignmentText: null,
        }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(res2.status).toBe(200);
      const cleared = await prisma.job.findUnique({ where: { id: job.id } });
      expect(cleared?.screeningFormUrl).toBeNull();
      expect(cleared?.calendlyUrl).toBeNull();
      expect(cleared?.assignmentText).toBeNull();
      // untouched field survives a partial update
      expect(cleared?.title).toBe("Process");
    });

    it("extracts Drive/Sheets IDs from URLs and passes raw IDs through", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Drive", status: "OPEN" } });
      const { PUT } = await import("@/app/api/jobs/[id]/route");

      const res = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}`, "PUT", {
          driveFolderId: "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456?usp=sharing",
          trackerSheetId: "https://docs.google.com/spreadsheets/d/1ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210/edit#gid=0",
          jdDocId: "1JdDocIdAbCdEfGhIjKlMnOpQrStUvWxYz",
          resumesFolderId: "short-id",
          responsesTabName: "Form Responses 1",
        }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.driveFolderId).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456");
      expect(json.data.trackerSheetId).toBe("1ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210");
      expect(json.data.jdDocId).toBe("1JdDocIdAbCdEfGhIjKlMnOpQrStUvWxYz");
      expect(json.data.resumesFolderId).toBe("short-id");
      expect(json.data.responsesTabName).toBe("Form Responses 1");

      const stored = await prisma.job.findUnique({ where: { id: job.id } });
      expect(stored?.driveFolderId).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456");
      expect(stored?.trackerSheetId).toBe("1ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210");
    });

    it("rejects an invalid URL with 422 VALIDATION_ERROR", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Bad URL", status: "OPEN" } });
      const { PUT } = await import("@/app/api/jobs/[id]/route");

      const res = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}`, "PUT", { screeningFormUrl: "not-a-url" }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(res.status).toBe(422);
      const json = await res.json();
      expect(json.error.code).toBe("VALIDATION_ERROR");

      const res2 = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}`, "PUT", { calendlyUrl: "nope" }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(res2.status).toBe(422);

      const stored = await prisma.job.findUnique({ where: { id: job.id } });
      expect(stored?.screeningFormUrl).toBeNull();
    });

    it("rejects an invalid status and returns 404 for an unknown job", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "S", status: "OPEN" } });
      const { PUT } = await import("@/app/api/jobs/[id]/route");

      const res = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}`, "PUT", { status: "PAUSED" }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(res.status).toBe(422);

      const res404 = await PUT(jsonReq("http://localhost/api/jobs/nope", "PUT", { title: "x" }), {
        params: Promise.resolve({ id: "nope" }),
      });
      expect(res404.status).toBe(404);
    });
  });

  describe("DELETE /api/jobs/[id]", () => {
    it("archives a job (sets status=ARCHIVED)", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "To Archive", status: "OPEN" } });

      const { DELETE } = await import("@/app/api/jobs/[id]/route");
      const res = await DELETE(new NextRequest(`http://localhost/api/jobs/${job.id}`, { method: "DELETE" }), {
        params: Promise.resolve({ id: job.id }),
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.status).toBe("ARCHIVED");

      const updated = await prisma.job.findUnique({ where: { id: job.id } });
      expect(updated?.status).toBe("ARCHIVED");
    });

    it("returns 404 for an unknown job", async () => {
      const { DELETE } = await import("@/app/api/jobs/[id]/route");
      const res = await DELETE(new NextRequest("http://localhost/api/jobs/nope", { method: "DELETE" }), {
        params: Promise.resolve({ id: "nope" }),
      });
      expect(res.status).toBe(404);
    });
  });

  describe("PUT /api/jobs/[id]/scoring", () => {
    it("upserts scoring criteria", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Scoring Test", status: "OPEN" } });

      const { PUT } = await import("@/app/api/jobs/[id]/scoring/route");
      const res = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}/scoring`, "PUT", {
          skillsWeight: 0.4,
          experienceWeight: 0.3,
          educationWeight: 0.1,
          relevanceWeight: 0.2,
          requiredSkills: ["TypeScript"],
          preferredSkills: ["React"],
          minExperienceYears: 2,
          minEducationLevel: "BACHELOR",
        }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.skillsWeight).toBe(0.4);
      expect(json.data.requiredSkills).toEqual(["TypeScript"]);
    });

    it("rejects if weights do not sum to 1.0", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({ data: { title: "Weight Test", status: "OPEN" } });

      const { PUT } = await import("@/app/api/jobs/[id]/scoring/route");
      const res = await PUT(
        jsonReq(`http://localhost/api/jobs/${job.id}/scoring`, "PUT", {
          skillsWeight: 0.5,
          experienceWeight: 0.5,
          educationWeight: 0.5,
          relevanceWeight: 0.5,
        }),
        { params: Promise.resolve({ id: job.id }) }
      );
      expect(res.status).toBe(422);
    });
  });
});
