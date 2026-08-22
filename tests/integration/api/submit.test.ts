import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock AI scoring to avoid real LLM calls in submit tests
vi.mock("@/lib/ai/score-application", () => ({
  scoreApplication: vi.fn().mockResolvedValue(undefined),
  MissingProfileError: class MissingProfileError extends Error {},
  ScoringError: class ScoringError extends Error {},
}));

describe("Public form submission API integration tests", () => {
  let token: string;
  let applicationId: string;
  let formId: string;
  let questionId: string;

  beforeEach(async () => {
    const { prisma } = await import("@/lib/prisma");

    await prisma.formResponse.deleteMany();
    await prisma.stageHistory.deleteMany();
    await prisma.applicationScore.deleteMany();
    await prisma.formQuestion.deleteMany();
    await prisma.screeningForm.deleteMany();
    await prisma.application.deleteMany();
    await prisma.candidateProfile.deleteMany();
    await prisma.candidate.deleteMany();
    await prisma.job.deleteMany();

    // Set up test data
    const job = await prisma.job.create({ data: { title: "Dev Job", status: "OPEN" } });
    const candidate = await prisma.candidate.create({
      data: { firstName: "Jane", lastName: "Doe", email: "jane@example.com" },
    });
    const app = await prisma.application.create({
      data: {
        candidateId: candidate.id,
        jobId: job.id,
        stage: "APPLIED",
      },
    });
    applicationId = app.id;
    token = app.formToken;

    const form = await prisma.screeningForm.create({
      data: { jobId: job.id, title: "Screening", isActive: true },
    });
    formId = form.id;

    const q = await prisma.formQuestion.create({
      data: { formId: form.id, order: 1, text: "Why do you want this role?", required: true },
    });
    questionId = q.id;
  });

  describe("GET /api/submit/[token]", () => {
    it("returns form data for a valid token", async () => {
      const { GET } = await import("@/app/api/submit/[token]/route");
      const req = new NextRequest(`http://localhost/api/submit/${token}`);
      const res = await GET(req, { params: Promise.resolve({ token }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.formTitle).toBe("Screening");
      expect(json.data.questions).toHaveLength(1);
      expect(json.data.questions[0].text).toBe("Why do you want this role?");
      expect(json.data.candidateName).toBe("Jane Doe");
    });

    it("returns 404 for an invalid token", async () => {
      const { GET } = await import("@/app/api/submit/[token]/route");
      const req = new NextRequest("http://localhost/api/submit/invalid-token-xyz");
      const res = await GET(req, { params: Promise.resolve({ token: "invalid-token-xyz" }) });
      expect(res.status).toBe(404);
    });

    it("returns 409 if form already submitted", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.formResponse.create({
        data: {
          formId,
          applicationId,
          answers: JSON.stringify([{ questionId, answer: "Test" }]),
        },
      });

      const { GET } = await import("@/app/api/submit/[token]/route");
      const req = new NextRequest(`http://localhost/api/submit/${token}`);
      const res = await GET(req, { params: Promise.resolve({ token }) });
      expect(res.status).toBe(409);
    });
  });

  describe("POST /api/submit/[token]", () => {
    it("creates form response and transitions to SCREENING", async () => {
      const { POST } = await import("@/app/api/submit/[token]/route");
      const req = new NextRequest(`http://localhost/api/submit/${token}`, {
        method: "POST",
        body: JSON.stringify({
          answers: [{ questionId, answer: "Because it's a great opportunity" }],
        }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req, { params: Promise.resolve({ token }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.message).toBe("Submitted successfully");

      // Verify stage changed to SCREENING
      const { prisma } = await import("@/lib/prisma");
      const app = await prisma.application.findUnique({ where: { id: applicationId } });
      expect(app?.stage).toBe("SCREENING");

      // Verify FormResponse created
      const responses = await prisma.formResponse.findMany({ where: { applicationId } });
      expect(responses).toHaveLength(1);
      const answers = JSON.parse(responses[0].answers);
      expect(answers[0].answer).toBe("Because it's a great opportunity");
    });

    it("returns 409 on duplicate submission", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.formResponse.create({
        data: {
          formId,
          applicationId,
          answers: JSON.stringify([{ questionId, answer: "First" }]),
        },
      });

      const { POST } = await import("@/app/api/submit/[token]/route");
      const req = new NextRequest(`http://localhost/api/submit/${token}`, {
        method: "POST",
        body: JSON.stringify({
          answers: [{ questionId, answer: "Second attempt" }],
        }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req, { params: Promise.resolve({ token }) });
      expect(res.status).toBe(409);
    });

    it("returns 422 when required question not answered", async () => {
      const { POST } = await import("@/app/api/submit/[token]/route");
      const req = new NextRequest(`http://localhost/api/submit/${token}`, {
        method: "POST",
        body: JSON.stringify({
          answers: [{ questionId, answer: "" }], // empty = not answered
        }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req, { params: Promise.resolve({ token }) });
      expect(res.status).toBe(422);
    });

    it("returns 404 for invalid token", async () => {
      const { POST } = await import("@/app/api/submit/[token]/route");
      const req = new NextRequest("http://localhost/api/submit/bad-token", {
        method: "POST",
        body: JSON.stringify({ answers: [] }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req, { params: Promise.resolve({ token: "bad-token" }) });
      expect(res.status).toBe(404);
    });
  });
});
