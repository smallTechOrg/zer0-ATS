import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock auth
vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

// Mock the action-email module (owned by P4-3). The stage route must call it
// exactly once on → SHORTLISTED and never fail the request because of it.
const sendActionEmailMock = vi.fn().mockResolvedValue({
  ok: true,
  emailLogId: "x",
  resolvedType: "SHORTLIST",
  stage: "SHORTLISTED",
});
vi.mock("@/lib/email/actions", () => ({
  sendActionEmail: sendActionEmailMock,
}));

function putStage(id: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/applications/${id}/stage`, {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("PUT /api/applications/[id]/stage", () => {
  let applicationId: string;
  let jobId: string;
  let candidateId: string;

  beforeEach(async () => {
    sendActionEmailMock.mockClear();
    const { prisma } = await import("@/lib/prisma");

    await prisma.emailLog.deleteMany();
    await prisma.stageHistory.deleteMany();
    await prisma.interviewFeedback.deleteMany();
    await prisma.formResponse.deleteMany();
    await prisma.applicationScore.deleteMany();
    await prisma.application.deleteMany();
    await prisma.candidateProfile.deleteMany();
    await prisma.candidate.deleteMany();
    await prisma.job.deleteMany();

    const job = await prisma.job.create({ data: { title: "AI Engineer", status: "OPEN" } });
    const candidate = await prisma.candidate.create({
      data: { firstName: "Alice", lastName: "Smith", email: "alice@example.com", priority: "HIGH" },
    });
    const app = await prisma.application.create({
      data: { candidateId: candidate.id, jobId: job.id, stage: "NEW" },
    });
    applicationId = app.id;
    jobId = job.id;
    candidateId = candidate.id;
  });

  async function setStage(stage: string, extra: Record<string, unknown> = {}) {
    const { prisma } = await import("@/lib/prisma");
    await prisma.application.update({ where: { id: applicationId }, data: { stage, ...extra } });
  }

  it("NEW → SCREENING_SENT sets screeningSentAt and returns the full application", async () => {
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const before = Date.now();
    const res = await PUT(putStage(applicationId, { stage: "SCREENING_SENT" }), ctx(applicationId));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.data.application.stage).toBe("SCREENING_SENT");
    expect(json.data.application.screeningSentAt).not.toBeNull();
    expect(new Date(json.data.application.screeningSentAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(json.data.application.candidate.id).toBe(candidateId);
    expect(json.data.application.job.id).toBe(jobId);
    expect(Array.isArray(json.data.application.stageHistory)).toBe(true);
    expect(Array.isArray(json.data.application.emailLogs)).toBe(true);
    expect(json.data.email).toBeNull();
    expect(sendActionEmailMock).not.toHaveBeenCalled();

    const { prisma } = await import("@/lib/prisma");
    const row = await prisma.application.findUniqueOrThrow({ where: { id: applicationId } });
    expect(row.stage).toBe("SCREENING_SENT");
    expect(row.screeningSentAt).not.toBeNull();
  });

  it("does not overwrite an existing screeningSentAt (??= semantics)", async () => {
    const existing = new Date("2026-01-02T03:04:05.000Z");
    await setStage("NEW", { screeningSentAt: existing });
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "SCREENING_SENT" }), ctx(applicationId));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(new Date(json.data.application.screeningSentAt).toISOString()).toBe(existing.toISOString());
  });

  it("SCREENING_SENT → FORM_FILLED sets formFilledAt", async () => {
    await setStage("SCREENING_SENT", { screeningSentAt: new Date() });
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "FORM_FILLED" }), ctx(applicationId));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.application.stage).toBe("FORM_FILLED");
    expect(json.data.application.formFilledAt).not.toBeNull();
  });

  it("→ INTERVIEW_SCHEDULED without interviewAt → 422 VALIDATION_ERROR, stage unchanged", async () => {
    await setStage("SHORTLISTED");
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "INTERVIEW_SCHEDULED" }), ctx(applicationId));
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(json.error.message).toMatch(/interviewAt required/i);

    const { prisma } = await import("@/lib/prisma");
    const row = await prisma.application.findUniqueOrThrow({ where: { id: applicationId } });
    expect(row.stage).toBe("SHORTLISTED");
    expect(await prisma.stageHistory.count({ where: { applicationId } })).toBe(0);
  });

  it("→ INTERVIEW_SCHEDULED with interviewAt stores it", async () => {
    await setStage("SHORTLISTED");
    const when = "2026-10-01T09:30:00.000Z";
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(
      putStage(applicationId, { stage: "INTERVIEW_SCHEDULED", interviewAt: when }),
      ctx(applicationId)
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.application.stage).toBe("INTERVIEW_SCHEDULED");
    expect(new Date(json.data.application.interviewAt).toISOString()).toBe(when);
  });

  it("→ INTERVIEW_SCHEDULED with existing interviewAt and no body value keeps the existing one", async () => {
    const existing = new Date("2026-10-05T10:00:00.000Z");
    await setStage("SHORTLISTED", { interviewAt: existing });
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "INTERVIEW_SCHEDULED" }), ctx(applicationId));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(new Date(json.data.application.interviewAt).toISOString()).toBe(existing.toISOString());
  });

  it("rejects a malformed interviewAt with 422", async () => {
    await setStage("SHORTLISTED");
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(
      putStage(applicationId, { stage: "INTERVIEW_SCHEDULED", interviewAt: "next tuesday" }),
      ctx(applicationId)
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("→ SHORTLISTED calls sendActionEmail once and reports email.status SENT", async () => {
    await setStage("FORM_FILLED");
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "SHORTLISTED" }), ctx(applicationId));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.application.stage).toBe("SHORTLISTED");
    expect(json.data.email).toEqual({ type: "SHORTLIST", status: "SENT" });
    expect(sendActionEmailMock).toHaveBeenCalledTimes(1);
    expect(sendActionEmailMock).toHaveBeenCalledWith(applicationId, "SHORTLIST");
  });

  it("→ SHORTLISTED still returns 200 with email.status FAILED when sendActionEmail reports ok:false", async () => {
    await setStage("FORM_FILLED");
    sendActionEmailMock.mockResolvedValueOnce({
      ok: false,
      emailLogId: "y",
      resolvedType: "SHORTLIST",
      stage: "SHORTLISTED",
      error: "SMTP boom",
    });
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "SHORTLISTED" }), ctx(applicationId));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.application.stage).toBe("SHORTLISTED");
    expect(json.data.email.status).toBe("FAILED");
    expect(json.data.email.error).toBe("SMTP boom");
  });

  it("→ SHORTLISTED still returns 200 with email.status SKIPPED when sendActionEmail throws a precondition error", async () => {
    await setStage("FORM_FILLED");
    const preconditionError = Object.assign(new Error("Calendly URL not configured"), {
      code: "CALENDLY_NOT_CONFIGURED",
    });
    sendActionEmailMock.mockRejectedValueOnce(preconditionError);
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "SHORTLISTED" }), ctx(applicationId));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.application.stage).toBe("SHORTLISTED");
    expect(json.data.email.type).toBe("SHORTLIST");
    expect(json.data.email.status).toBe("SKIPPED");
    expect(json.data.email.error).toContain("Calendly URL not configured");
  });

  it("→ HIRED sets decidedAt and hiringDecision HIRE", async () => {
    await setStage("INTERVIEW_SCHEDULED", { interviewAt: new Date() });
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "HIRED" }), ctx(applicationId));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.application.stage).toBe("HIRED");
    expect(json.data.application.hiringDecision).toBe("HIRE");
    expect(json.data.application.decidedAt).not.toBeNull();
  });

  it("→ REJECTED sets decidedAt and hiringDecision REJECT, but keeps a non-PENDING decision", async () => {
    await setStage("ON_HOLD", { hiringDecision: "HOLD" });
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "REJECTED" }), ctx(applicationId));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.application.stage).toBe("REJECTED");
    expect(json.data.application.hiringDecision).toBe("HOLD");
    expect(json.data.application.decidedAt).not.toBeNull();
    expect(sendActionEmailMock).not.toHaveBeenCalled();
  });

  it("→ ON_HOLD changes no timestamps or decision", async () => {
    await setStage("NEW");
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "ON_HOLD" }), ctx(applicationId));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.application.stage).toBe("ON_HOLD");
    expect(json.data.application.hiringDecision).toBe("PENDING");
    expect(json.data.application.decidedAt).toBeNull();
    expect(json.data.application.screeningSentAt).toBeNull();
  });

  it("invalid pair (NEW → HIRED) → 400 INVALID_TRANSITION", async () => {
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "HIRED" }), ctx(applicationId));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe("INVALID_TRANSITION");
  });

  it("from HIRED → 400 TERMINAL_STAGE", async () => {
    await setStage("HIRED");
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "REJECTED" }), ctx(applicationId));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe("TERMINAL_STAGE");
  });

  it("unknown stage value → 422 VALIDATION_ERROR", async () => {
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage(applicationId, { stage: "APPLIED" }), ctx(applicationId));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
  });

  it("unknown application → 404", async () => {
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(putStage("nope", { stage: "SCREENING_SENT" }), ctx("nope"));
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("NOT_FOUND");
  });

  it("creates a StageHistory row with from/to/note", async () => {
    const { PUT } = await import("@/app/api/applications/[id]/stage/route");
    const res = await PUT(
      putStage(applicationId, { stage: "SCREENING_SENT", note: "Sent via Gmail" }),
      ctx(applicationId)
    );
    expect(res.status).toBe(200);

    const { prisma } = await import("@/lib/prisma");
    const rows = await prisma.stageHistory.findMany({ where: { applicationId } });
    expect(rows).toHaveLength(1);
    expect(rows[0].fromStage).toBe("NEW");
    expect(rows[0].toStage).toBe("SCREENING_SENT");
    expect(rows[0].note).toBe("Sent via Gmail");

    const json = await res.json();
    expect(json.data.application.stageHistory).toHaveLength(1);
    expect(json.data.application.stageHistory[0].note).toBe("Sent via Gmail");
  });
});

describe("GET /api/applications", () => {
  let jobA: string;
  let jobB: string;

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
    await prisma.job.deleteMany();

    const a = await prisma.job.create({ data: { title: "Job A", status: "OPEN" } });
    const b = await prisma.job.create({ data: { title: "Job B", status: "OPEN" } });
    jobA = a.id;
    jobB = b.id;

    const c1 = await prisma.candidate.create({
      data: { firstName: "One", lastName: "Person", email: "one@example.com", priority: "HIGH" },
    });
    const c2 = await prisma.candidate.create({
      data: { firstName: "Two", lastName: "Person", email: "two@example.com" },
    });
    const c3 = await prisma.candidate.create({
      data: { firstName: "Three", lastName: "Person", email: "three@example.com" },
    });

    const app1 = await prisma.application.create({
      data: { candidateId: c1.id, jobId: a.id, stage: "SHORTLISTED", hiringDecision: "HIRE" },
    });
    await prisma.application.create({ data: { candidateId: c2.id, jobId: a.id, stage: "NEW" } });
    await prisma.application.create({ data: { candidateId: c3.id, jobId: b.id, stage: "SHORTLISTED" } });

    await prisma.interviewFeedback.createMany({
      data: [
        {
          applicationId: app1.id,
          interviewerName: "Sai",
          rating: 4,
          criteriaScores: JSON.stringify({ communication: 8 }),
          notes: "Great",
        },
        {
          applicationId: app1.id,
          interviewerName: "Vivek",
          rating: 3,
          criteriaScores: "{}",
          notes: "Good",
        },
      ],
    });
    await prisma.applicationScore.create({
      data: {
        applicationId: app1.id,
        total: 77.5,
        skillsScore: 80,
        experienceScore: 75,
        educationScore: 100,
        relevanceScore: 60,
        skillsReasoning: "s",
        experienceReasoning: "e",
        educationReasoning: "d",
        relevanceReasoning: "r",
      },
    });
  });

  it("filters by stage and returns the api.md item shape incl. feedbackSummary", async () => {
    const { GET } = await import("@/app/api/applications/route");
    const res = await GET(new NextRequest("http://localhost/api/applications?stage=SHORTLISTED"));
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.data.total).toBe(2);
    expect(json.data.page).toBe(1);
    expect(json.data.pageSize).toBe(50);
    expect(json.data.items).toHaveLength(2);
    for (const item of json.data.items) expect(item.stage).toBe("SHORTLISTED");

    const one = json.data.items.find((i: { candidate: { email: string } }) => i.candidate.email === "one@example.com");
    expect(one).toBeDefined();
    expect(one).toMatchObject({
      stage: "SHORTLISTED",
      hiringDecision: "HIRE",
      screeningSentAt: null,
      formFilledAt: null,
      interviewAt: null,
      candidate: { firstName: "One", lastName: "Person", email: "one@example.com", priority: "HIGH" },
      job: { id: jobA, title: "Job A" },
      score: { total: 77.5 },
      feedbackSummary: { count: 2, averageRating: 3.5 },
    });
    expect(typeof one.id).toBe("string");
    expect(typeof one.appliedAt).toBe("string");
    // Only the api.md keys on score / feedbackSummary
    expect(Object.keys(one.score)).toEqual(["total"]);
    expect(Object.keys(one.feedbackSummary).sort()).toEqual(["averageRating", "count"]);

    const three = json.data.items.find((i: { candidate: { email: string } }) => i.candidate.email === "three@example.com");
    expect(three.score).toBeNull();
    expect(three.feedbackSummary).toEqual({ count: 0, averageRating: null });
    expect(three.candidate.priority).toBeNull();
  });

  it("filters by jobId and hiringDecision", async () => {
    const { GET } = await import("@/app/api/applications/route");
    const byJob = await (await GET(new NextRequest(`http://localhost/api/applications?jobId=${jobB}`))).json();
    expect(byJob.data.total).toBe(1);
    expect(byJob.data.items[0].job.id).toBe(jobB);

    const byDecision = await (
      await GET(new NextRequest("http://localhost/api/applications?hiringDecision=HIRE"))
    ).json();
    expect(byDecision.data.total).toBe(1);
    expect(byDecision.data.items[0].candidate.email).toBe("one@example.com");
  });

  it("paginates and caps pageSize at 100", async () => {
    const { GET } = await import("@/app/api/applications/route");
    const p1 = await (await GET(new NextRequest("http://localhost/api/applications?page=1&pageSize=2"))).json();
    expect(p1.data.total).toBe(3);
    expect(p1.data.items).toHaveLength(2);
    expect(p1.data.pageSize).toBe(2);
    const p2 = await (await GET(new NextRequest("http://localhost/api/applications?page=2&pageSize=2"))).json();
    expect(p2.data.page).toBe(2);
    expect(p2.data.items).toHaveLength(1);

    const big = await (await GET(new NextRequest("http://localhost/api/applications?pageSize=500"))).json();
    expect(big.data.pageSize).toBe(100);
  });

  it("rejects an unknown stage or hiringDecision with 422", async () => {
    const { GET } = await import("@/app/api/applications/route");
    const r1 = await GET(new NextRequest("http://localhost/api/applications?stage=APPLIED"));
    expect(r1.status).toBe(422);
    expect((await r1.json()).error.code).toBe("VALIDATION_ERROR");
    const r2 = await GET(new NextRequest("http://localhost/api/applications?hiringDecision=MAYBE"));
    expect(r2.status).toBe(422);
  });
});

describe("POST /api/applications/[id]/rescore", () => {
  it("returns 422 PROFILE_MISSING when the candidate has no parsed profile", async () => {
    const { prisma } = await import("@/lib/prisma");
    await prisma.stageHistory.deleteMany();
    await prisma.applicationScore.deleteMany();
    await prisma.application.deleteMany();
    await prisma.candidateProfile.deleteMany();
    await prisma.candidate.deleteMany();
    await prisma.job.deleteMany();
    const job = await prisma.job.create({ data: { title: "Job", status: "OPEN" } });
    const cand = await prisma.candidate.create({
      data: { firstName: "No", lastName: "Profile", email: "noprofile@example.com" },
    });
    const app = await prisma.application.create({ data: { candidateId: cand.id, jobId: job.id } });

    const { POST } = await import("@/app/api/applications/[id]/rescore/route");
    const res = await POST(
      new NextRequest(`http://localhost/api/applications/${app.id}/rescore`, { method: "POST" }),
      ctx(app.id)
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.code).toBe("PROFILE_MISSING");
  });

  it("returns 404 for an unknown application", async () => {
    const { POST } = await import("@/app/api/applications/[id]/rescore/route");
    const res = await POST(
      new NextRequest("http://localhost/api/applications/nope/rescore", { method: "POST" }),
      ctx("nope")
    );
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("NOT_FOUND");
  });
});
