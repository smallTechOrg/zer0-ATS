import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

/**
 * P4-2 (concurrent slice) owns `@/lib/pipeline/transitions` and its Phase 4
 * `applyTransition`. If the real module already exports it we use the real
 * implementation; otherwise (old Phase 1 matrix still on disk) we substitute a
 * minimal Phase 4-faithful stand-in so the decision route can be exercised.
 * Only the decision tests depend on this module.
 */
vi.mock("@/lib/pipeline/transitions", async (importOriginal) => {
  const original = (await importOriginal()) as Record<string, unknown>;
  if (typeof original.applyTransition === "function") return original;

  const { prisma } = await import("@/lib/prisma");
  class TransitionError extends Error {
    code: "INVALID_TRANSITION" | "TERMINAL_STAGE";
    constructor(code: "INVALID_TRANSITION" | "TERMINAL_STAGE", message: string) {
      super(message);
      this.name = "TransitionError";
      this.code = code;
    }
  }
  const TERMINAL = ["HIRED", "REJECTED"];
  const ALLOWED: Record<string, string[]> = {
    NEW: ["SCREENING_SENT", "FORM_FILLED", "ON_HOLD", "SHORTLISTED", "REJECTED"],
    SCREENING_SENT: ["FORM_FILLED", "ON_HOLD", "SHORTLISTED", "REJECTED"],
    FORM_FILLED: ["ON_HOLD", "SHORTLISTED", "REJECTED"],
    ON_HOLD: ["SHORTLISTED", "REJECTED"],
    SHORTLISTED: ["INTERVIEW_SCHEDULED", "ON_HOLD", "REJECTED"],
    INTERVIEW_SCHEDULED: ["HIRED", "REJECTED", "ON_HOLD"],
    HIRED: [],
    REJECTED: [],
  };
  async function applyTransition(
    applicationId: string,
    toStage: string,
    opts?: { note?: string | null; interviewAt?: Date | null }
  ) {
    const app = await prisma.application.findUniqueOrThrow({ where: { id: applicationId } });
    if (TERMINAL.includes(app.stage)) {
      throw new TransitionError("TERMINAL_STAGE", `Stage ${app.stage} is terminal`);
    }
    if (!ALLOWED[app.stage]?.includes(toStage)) {
      throw new TransitionError("INVALID_TRANSITION", `Invalid transition from ${app.stage} to ${toStage}`);
    }
    await prisma.stageHistory.create({
      data: { applicationId, fromStage: app.stage, toStage, note: opts?.note ?? null },
    });
    return prisma.application.update({
      where: { id: applicationId },
      data: { stage: toStage, ...(opts?.interviewAt ? { interviewAt: opts.interviewAt } : {}) },
    });
  }
  return { ...original, TransitionError, applyTransition };
});

type Params<T> = { params: Promise<T> };
const p = <T,>(v: T): Params<T> => ({ params: Promise.resolve(v) });

function jsonReq(url: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("Feedback + decision + application detail API", () => {
  let jobId: string;
  let applicationId: string; // stage INTERVIEW_SCHEDULED
  let otherApplicationId: string; // stage NEW

  beforeEach(async () => {
    const { prisma } = await import("@/lib/prisma");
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

    const job = await prisma.job.create({ data: { title: "AI Engineer", status: "OPEN" } });
    jobId = job.id;
    const alice = await prisma.candidate.create({
      data: { firstName: "Alice", lastName: "Smith", email: "alice@example.com" },
    });
    const bob = await prisma.candidate.create({
      data: { firstName: "Bob", lastName: "Jones", email: "bob@example.com" },
    });
    const app = await prisma.application.create({
      data: {
        candidateId: alice.id,
        jobId,
        stage: "INTERVIEW_SCHEDULED",
        interviewAt: new Date("2026-09-10T10:00:00.000Z"),
      },
    });
    applicationId = app.id;
    const other = await prisma.application.create({
      data: { candidateId: bob.id, jobId, stage: "NEW" },
    });
    otherApplicationId = other.id;
  });

  async function postFeedback(appId: string, body: unknown) {
    const { POST } = await import("@/app/api/applications/[id]/feedback/route");
    const res = await POST(jsonReq(`/api/applications/${appId}/feedback`, "POST", body), p({ id: appId }));
    return { status: res.status, json: await res.json() };
  }

  const validFeedback = (overrides: Record<string, unknown> = {}) => ({
    interviewerName: "Sai",
    rating: 3,
    criteriaScores: { communication: 7, programming: 8 },
    notes: "Solid fundamentals.",
    ...overrides,
  });

  describe("POST /api/applications/[id]/feedback", () => {
    it("creates two feedbacks (3 and 4) and returns an averageRating of 3.5", async () => {
      const first = await postFeedback(applicationId, validFeedback());
      expect(first.status).toBe(201);
      expect(first.json.data.created).toBe(true);
      expect(first.json.data.feedback.interviewerName).toBe("Sai");
      expect(first.json.data.feedback.criteriaScores).toEqual({ communication: 7, programming: 8 });
      expect(first.json.data.driveMirror).toEqual({ queued: false });
      expect(first.json.data.summary).toEqual({
        count: 1,
        averageRating: 3,
        recommendCount: 1,
        perCriteriaAverage: { communication: 7, programming: 8 },
      });

      const second = await postFeedback(
        applicationId,
        validFeedback({ interviewerName: "Vivek", rating: 4, criteriaScores: { communication: 9 }, notes: "Hire." })
      );
      expect(second.status).toBe(201);
      expect(second.json.data.summary.count).toBe(2);
      expect(second.json.data.summary.averageRating).toBe(3.5);
      expect(second.json.data.summary.recommendCount).toBe(2);
      expect(second.json.data.summary.perCriteriaAverage).toEqual({ communication: 8, programming: 8 });

      const { prisma } = await import("@/lib/prisma");
      const rows = await prisma.interviewFeedback.findMany({ where: { applicationId } });
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.source === "ATS")).toBe(true);
    });

    it("upserts on a case-insensitive interviewer name (200, keeps original casing, still 2 rows)", async () => {
      await postFeedback(applicationId, validFeedback());
      await postFeedback(applicationId, validFeedback({ interviewerName: "Vivek", rating: 4 }));

      const res = await postFeedback(
        applicationId,
        validFeedback({ interviewerName: "sai", rating: 2, notes: "Changed my mind.", criteriaScores: { leadership: 3 } })
      );
      expect(res.status).toBe(200);
      expect(res.json.data.created).toBe(false);
      expect(res.json.data.feedback.interviewerName).toBe("Sai");
      expect(res.json.data.feedback.rating).toBe(2);
      expect(res.json.data.feedback.notes).toBe("Changed my mind.");
      expect(res.json.data.feedback.criteriaScores).toEqual({ leadership: 3 });
      expect(res.json.data.summary.count).toBe(2);
      expect(res.json.data.summary.averageRating).toBe(3);
      expect(res.json.data.summary.recommendCount).toBe(1);

      const { prisma } = await import("@/lib/prisma");
      expect(await prisma.interviewFeedback.count({ where: { applicationId } })).toBe(2);
    });

    it("rejects a rating of 5 with 422", async () => {
      const res = await postFeedback(applicationId, validFeedback({ rating: 5 }));
      expect(res.status).toBe(422);
      expect(res.json.error.code).toBe("VALIDATION_ERROR");
    });

    it("rejects whitespace-only notes with 422", async () => {
      const res = await postFeedback(applicationId, validFeedback({ notes: "   " }));
      expect(res.status).toBe(422);
      expect(res.json.error.code).toBe("VALIDATION_ERROR");
    });

    it("rejects criteriaScores with an unknown key or out-of-range value with 422", async () => {
      const unknown = await postFeedback(applicationId, validFeedback({ criteriaScores: { charisma: 5 } }));
      expect(unknown.status).toBe(422);
      const range = await postFeedback(applicationId, validFeedback({ criteriaScores: { communication: 11 } }));
      expect(range.status).toBe(422);
    });

    it("returns 404 for an unknown application", async () => {
      const res = await postFeedback("nope", validFeedback());
      expect(res.status).toBe(404);
    });
  });

  describe("GET /api/applications/[id]/feedback", () => {
    it("lists items ascending by submittedAt with summary and decision fields", async () => {
      await postFeedback(applicationId, validFeedback({ submittedAt: "2026-09-02T09:00:00.000Z" }));
      await postFeedback(
        applicationId,
        validFeedback({ interviewerName: "Gunjan", rating: 4, submittedAt: "2026-09-01T09:00:00.000Z" })
      );
      const { GET } = await import("@/app/api/applications/[id]/feedback/route");
      const res = await GET(jsonReq(`/api/applications/${applicationId}/feedback`, "GET"), p({ id: applicationId }));
      expect(res.status).toBe(200);
      const { data } = await res.json();
      expect(data.items.map((i: { interviewerName: string }) => i.interviewerName)).toEqual(["Gunjan", "Sai"]);
      expect(data.items[0].criteriaScores).toEqual({ communication: 7, programming: 8 });
      expect(data.summary.averageRating).toBe(3.5);
      expect(data.hiringDecision).toBe("PENDING");
      expect(data.hiringDecisionNotes).toBeNull();
      expect(data.decidedAt).toBeNull();
      expect(data.feedbackDocId).toBeNull();
      expect(data.feedbackDocSyncedAt).toBeNull();
    });
  });

  describe("PUT / DELETE /api/applications/[id]/feedback/[fid]", () => {
    it("PUT updates the row and refreshes the summary", async () => {
      const created = await postFeedback(applicationId, validFeedback());
      const fid = created.json.data.feedback.id as string;
      const { PUT } = await import("@/app/api/applications/[id]/feedback/[fid]/route");
      const res = await PUT(
        jsonReq(`/api/applications/${applicationId}/feedback/${fid}`, "PUT", { rating: 4, criteriaScores: { systemDesign: 9 } }),
        p({ id: applicationId, fid })
      );
      expect(res.status).toBe(200);
      const { data } = await res.json();
      expect(data.feedback.rating).toBe(4);
      expect(data.feedback.notes).toBe("Solid fundamentals.");
      expect(data.feedback.criteriaScores).toEqual({ systemDesign: 9 });
      expect(data.summary).toEqual({
        count: 1,
        averageRating: 4,
        recommendCount: 1,
        perCriteriaAverage: { systemDesign: 9 },
      });
    });

    it("PUT validates the same rules (rating 0 -> 422)", async () => {
      const created = await postFeedback(applicationId, validFeedback());
      const fid = created.json.data.feedback.id as string;
      const { PUT } = await import("@/app/api/applications/[id]/feedback/[fid]/route");
      const res = await PUT(
        jsonReq(`/api/applications/${applicationId}/feedback/${fid}`, "PUT", { rating: 0 }),
        p({ id: applicationId, fid })
      );
      expect(res.status).toBe(422);
    });

    it("DELETE removes the row and the summary count drops to 1", async () => {
      const a = await postFeedback(applicationId, validFeedback());
      await postFeedback(applicationId, validFeedback({ interviewerName: "Vivek", rating: 4 }));
      const fid = a.json.data.feedback.id as string;
      const { DELETE } = await import("@/app/api/applications/[id]/feedback/[fid]/route");
      const res = await DELETE(
        jsonReq(`/api/applications/${applicationId}/feedback/${fid}`, "DELETE"),
        p({ id: applicationId, fid })
      );
      expect(res.status).toBe(200);
      const { data } = await res.json();
      expect(data.deleted).toBe(true);
      expect(data.summary.count).toBe(1);
      expect(data.summary.averageRating).toBe(4);
      const { prisma } = await import("@/lib/prisma");
      expect(await prisma.interviewFeedback.findUnique({ where: { id: fid } })).toBeNull();
    });

    it("returns 404 when fid belongs to another application (PUT and DELETE)", async () => {
      const created = await postFeedback(applicationId, validFeedback());
      const fid = created.json.data.feedback.id as string;
      const { PUT, DELETE } = await import("@/app/api/applications/[id]/feedback/[fid]/route");
      const put = await PUT(
        jsonReq(`/api/applications/${otherApplicationId}/feedback/${fid}`, "PUT", { rating: 1 }),
        p({ id: otherApplicationId, fid })
      );
      expect(put.status).toBe(404);
      const del = await DELETE(
        jsonReq(`/api/applications/${otherApplicationId}/feedback/${fid}`, "DELETE"),
        p({ id: otherApplicationId, fid })
      );
      expect(del.status).toBe(404);
      const { prisma } = await import("@/lib/prisma");
      expect(await prisma.interviewFeedback.findUnique({ where: { id: fid } })).not.toBeNull();
    });
  });

  describe("PUT /api/applications/[id]/decision", () => {
    async function decide(appId: string, body: unknown) {
      const { PUT } = await import("@/app/api/applications/[id]/decision/route");
      const res = await PUT(jsonReq(`/api/applications/${appId}/decision`, "PUT", body), p({ id: appId }));
      return { status: res.status, json: await res.json() };
    }

    it("HIRE from INTERVIEW_SCHEDULED moves the stage to HIRED and sets decidedAt", async () => {
      const res = await decide(applicationId, { hiringDecision: "HIRE", hiringDecisionNotes: "Unanimous." });
      expect(res.status).toBe(200);
      expect(res.json.data.stageChanged).toBe(true);
      expect(res.json.data.stageError).toBeNull();
      expect(res.json.data.application.stage).toBe("HIRED");
      expect(res.json.data.application.hiringDecision).toBe("HIRE");
      expect(res.json.data.application.hiringDecisionNotes).toBe("Unanimous.");
      expect(res.json.data.application.decidedAt).not.toBeNull();

      const { prisma } = await import("@/lib/prisma");
      const app = await prisma.application.findUniqueOrThrow({ where: { id: applicationId } });
      expect(app.stage).toBe("HIRED");
      expect(app.decidedAt).not.toBeNull();
      const history = await prisma.stageHistory.findFirst({ where: { applicationId, toStage: "HIRED" } });
      expect(history?.note).toBe("Hiring decision: HIRE");
    });

    it("HIRE from NEW saves the decision but reports stageError with HTTP 200", async () => {
      const res = await decide(otherApplicationId, { hiringDecision: "HIRE" });
      expect(res.status).toBe(200);
      expect(res.json.data.stageChanged).toBe(false);
      expect(typeof res.json.data.stageError).toBe("string");
      expect(res.json.data.stageError.length).toBeGreaterThan(0);
      expect(res.json.data.application.stage).toBe("NEW");
      expect(res.json.data.application.hiringDecision).toBe("HIRE");

      const { prisma } = await import("@/lib/prisma");
      const app = await prisma.application.findUniqueOrThrow({ where: { id: otherApplicationId } });
      expect(app.hiringDecision).toBe("HIRE");
      expect(app.stage).toBe("NEW");
      expect(app.decidedAt).not.toBeNull();
    });

    it("HOLD records the decision without changing the stage", async () => {
      const res = await decide(applicationId, { hiringDecision: "HOLD", hiringDecisionNotes: "Waiting on refs" });
      expect(res.status).toBe(200);
      expect(res.json.data.stageChanged).toBe(false);
      expect(res.json.data.stageError).toBeNull();
      expect(res.json.data.application.stage).toBe("INTERVIEW_SCHEDULED");
      expect(res.json.data.application.hiringDecision).toBe("HOLD");
      expect(res.json.data.application.decidedAt).not.toBeNull();
    });

    it("PENDING clears decidedAt; applyStage=false skips the transition; invalid decision -> 422", async () => {
      await decide(applicationId, { hiringDecision: "HOLD" });
      const pending = await decide(applicationId, { hiringDecision: "PENDING" });
      expect(pending.status).toBe(200);
      expect(pending.json.data.application.decidedAt).toBeNull();

      const noStage = await decide(applicationId, { hiringDecision: "REJECT", applyStage: false });
      expect(noStage.status).toBe(200);
      expect(noStage.json.data.stageChanged).toBe(false);
      expect(noStage.json.data.application.stage).toBe("INTERVIEW_SCHEDULED");
      expect(noStage.json.data.application.hiringDecision).toBe("REJECT");

      const bad = await decide(applicationId, { hiringDecision: "MAYBE" });
      expect(bad.status).toBe(422);

      const missing = await decide("nope", { hiringDecision: "HIRE" });
      expect(missing.status).toBe(404);
    });
  });

  describe("GET /api/applications/[id]", () => {
    it("includes feedbackSummary, wasInterviewed, driveLinks and parsed formResponse.answers", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.stageHistory.create({
        data: { applicationId: otherApplicationId, fromStage: "SHORTLISTED", toStage: "INTERVIEW_SCHEDULED" },
      });
      await prisma.formResponse.create({
        data: {
          applicationId: otherApplicationId,
          source: "IMPORT",
          answers: JSON.stringify([{ question: "What would you build?", answer: "A tiny ATS" }]),
        },
      });
      await postFeedback(otherApplicationId, validFeedback({ rating: 4 }));

      const { GET } = await import("@/app/api/applications/[id]/route");
      const res = await GET(jsonReq(`/api/applications/${otherApplicationId}`, "GET"), p({ id: otherApplicationId }));
      expect(res.status).toBe(200);
      const { data } = await res.json();
      expect(data.stage).toBe("NEW");
      expect(data.wasInterviewed).toBe(true); // via StageHistory row, interviewAt is null
      expect(data.feedbackSummary).toEqual({
        count: 1,
        averageRating: 4,
        recommendCount: 1,
        perCriteriaAverage: { communication: 7, programming: 8 },
      });
      expect(data.feedbacks).toHaveLength(1);
      expect(data.feedbacks[0].criteriaScores).toEqual({ communication: 7, programming: 8 });
      expect(data.formResponse.answers).toEqual([{ question: "What would you build?", answer: "A tiny ATS" }]);
      expect(data.driveLinks).toEqual({ resume: null, coverLetter: null, submissionDoc: null, feedbackDoc: null });
      expect(data.candidate.email).toBe("bob@example.com");
      expect(data.job.title).toBe("AI Engineer");
      expect(Array.isArray(data.stageHistory)).toBe(true);
      expect(Array.isArray(data.emailLogs)).toBe(true);
    });

    it("wasInterviewed is false with no interviewAt and no INTERVIEW_SCHEDULED history; builds Drive links from IDs", async () => {
      const { prisma } = await import("@/lib/prisma");
      const bob = await prisma.candidate.update({
        where: { email: "bob@example.com" },
        data: { resumeDriveFileId: "RES123", coverLetterDriveFileId: "CL456" },
      });
      await prisma.application.update({
        where: { id: otherApplicationId },
        data: { submissionDocId: "SUB789", feedbackDocId: "FB000" },
      });
      expect(bob.resumeDriveFileId).toBe("RES123");

      const { GET } = await import("@/app/api/applications/[id]/route");
      const res = await GET(jsonReq(`/api/applications/${otherApplicationId}`, "GET"), p({ id: otherApplicationId }));
      const { data } = await res.json();
      expect(data.wasInterviewed).toBe(false);
      expect(data.formResponse).toBeNull();
      expect(data.feedbackSummary.count).toBe(0);
      expect(data.feedbackSummary.averageRating).toBeNull();
      expect(data.driveLinks).toEqual({
        resume: "https://drive.google.com/file/d/RES123/view",
        coverLetter: "https://drive.google.com/file/d/CL456/view",
        submissionDoc: "https://docs.google.com/document/d/SUB789/edit",
        feedbackDoc: "https://docs.google.com/document/d/FB000/edit",
      });
    });

    it("returns 404 for an unknown application", async () => {
      const { GET } = await import("@/app/api/applications/[id]/route");
      const res = await GET(jsonReq(`/api/applications/nope`, "GET"), p({ id: "nope" }));
      expect(res.status).toBe(404);
    });
  });

  describe("PUT /api/applications/[id]", () => {
    it("rejects manualScore with 422", async () => {
      const { PUT } = await import("@/app/api/applications/[id]/route");
      const res = await PUT(
        jsonReq(`/api/applications/${applicationId}`, "PUT", { manualScore: 7 }),
        p({ id: applicationId })
      );
      expect(res.status).toBe(422);
      const json = await res.json();
      expect(json.error.code).toBe("VALIDATION_ERROR");
    });

    it("persists interviewAt, other timestamps and manualNotes; rejects malformed dates", async () => {
      const { PUT } = await import("@/app/api/applications/[id]/route");
      const res = await PUT(
        jsonReq(`/api/applications/${otherApplicationId}`, "PUT", {
          interviewAt: "2026-09-15T04:30:00.000Z",
          screeningSentAt: "2026-09-01T00:00:00.000Z",
          manualNotes: "Reschedule requested",
        }),
        p({ id: otherApplicationId })
      );
      expect(res.status).toBe(200);
      const { data } = await res.json();
      expect(data.interviewAt).toBe("2026-09-15T04:30:00.000Z");
      expect(data.screeningSentAt).toBe("2026-09-01T00:00:00.000Z");
      expect(data.manualNotes).toBe("Reschedule requested");

      const { prisma } = await import("@/lib/prisma");
      const app = await prisma.application.findUniqueOrThrow({ where: { id: otherApplicationId } });
      expect(app.interviewAt?.toISOString()).toBe("2026-09-15T04:30:00.000Z");

      // Nullable timestamps can be cleared
      const clear = await PUT(
        jsonReq(`/api/applications/${otherApplicationId}`, "PUT", { interviewAt: null }),
        p({ id: otherApplicationId })
      );
      expect(clear.status).toBe(200);
      expect((await clear.json()).data.interviewAt).toBeNull();

      const bad = await PUT(
        jsonReq(`/api/applications/${otherApplicationId}`, "PUT", { interviewAt: "next tuesday" }),
        p({ id: otherApplicationId })
      );
      expect(bad.status).toBe(422);

      const missing = await PUT(jsonReq(`/api/applications/nope`, "PUT", { manualNotes: "x" }), p({ id: "nope" }));
      expect(missing.status).toBe(404);
    });
  });
  // ─── Phase 5: doc mirroring routes ────────────────────────────────────────
  //
  // Precedence (documented): 404 unknown application → 400 DRIVE_FOLDER_NOT_LINKED
  // (job folder missing) → 409 GOOGLE_NOT_CONNECTED → 409 CONFLICT / 502 Google.
  // The folder is checked before the connection so an admin fixes the job link
  // first; in tests Google is never connected, so the Google API is never hit.
  describe("POST /api/applications/[id]/submission-doc + feedback-doc (P5)", () => {
    async function postSubmissionDoc(appId: string) {
      const { POST } = await import("@/app/api/applications/[id]/submission-doc/route");
      const res = await POST(jsonReq(`/api/applications/${appId}/submission-doc`, "POST"), p({ id: appId }));
      return { status: res.status, json: await res.json() };
    }
    async function postFeedbackDoc(appId: string) {
      const { POST } = await import("@/app/api/applications/[id]/feedback-doc/route");
      const res = await POST(jsonReq(`/api/applications/${appId}/feedback-doc`, "POST"), p({ id: appId }));
      return { status: res.status, json: await res.json() };
    }

    it("POST feedback reports driveMirror.queued=false when Google is not configured", async () => {
      const res = await postFeedback(applicationId, validFeedback());
      expect(res.status).toBe(201);
      expect(res.json.data.driveMirror).toEqual({ queued: false });
    });

    it("GET feedback exposes the three feedback-doc fields (null by default)", async () => {
      const { GET } = await import("@/app/api/applications/[id]/feedback/route");
      const res = await GET(jsonReq(`/api/applications/${applicationId}/feedback`, "GET"), p({ id: applicationId }));
      expect(res.status).toBe(200);
      const { data } = await res.json();
      expect(data.feedbackDocId).toBeNull();
      expect(data.feedbackDocSyncedAt).toBeNull();
      expect(data.feedbackDocParsedModifiedTime).toBeNull();
    });

    it("submission-doc: 404 unknown, 400 DRIVE_FOLDER_NOT_LINKED without a submissions folder", async () => {
      expect((await postSubmissionDoc("nope")).status).toBe(404);
      const res = await postSubmissionDoc(applicationId);
      expect(res.status).toBe(400);
      expect(res.json.error.code).toBe("DRIVE_FOLDER_NOT_LINKED");
    });

    it("submission-doc: 409 GOOGLE_NOT_CONNECTED once the folder is linked but Google is not connected", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.job.update({ where: { id: jobId }, data: { submissionsFolderId: "folder-sub" } });
      const res = await postSubmissionDoc(applicationId);
      expect(res.status).toBe(409);
      expect(res.json.error.code).toBe("GOOGLE_NOT_CONNECTED");
      expect(res.json.error.details).toEqual({ reason: "NOT_CONNECTED" });
      const app = await prisma.application.findUniqueOrThrow({ where: { id: applicationId } });
      expect(app.submissionDocId).toBeNull();
    });

    it("feedback-doc: 404 unknown, 400 without a feedbacks folder, 409 not connected; nothing stored", async () => {
      expect((await postFeedbackDoc("nope")).status).toBe(404);
      const noFolder = await postFeedbackDoc(applicationId);
      expect(noFolder.status).toBe(400);
      expect(noFolder.json.error.code).toBe("DRIVE_FOLDER_NOT_LINKED");

      const { prisma } = await import("@/lib/prisma");
      await prisma.job.update({ where: { id: jobId }, data: { feedbacksFolderId: "folder-fb" } });
      const notConnected = await postFeedbackDoc(applicationId);
      expect(notConnected.status).toBe(409);
      expect(notConnected.json.error.code).toBe("GOOGLE_NOT_CONNECTED");

      const app = await prisma.application.findUniqueOrThrow({ where: { id: applicationId } });
      expect(app.feedbackDocId).toBeNull();
      expect(app.feedbackDocSyncedAt).toBeNull();
    });
  });
});
