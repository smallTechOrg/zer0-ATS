import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock auth for all tests
vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

describe("Form builder API integration tests", () => {
  let jobId: string;

  beforeEach(async () => {
    const { prisma } = await import("@/lib/prisma");
    await prisma.formQuestion.deleteMany();
    await prisma.formResponse.deleteMany();
    await prisma.screeningForm.deleteMany();
    await prisma.application.deleteMany();
    await prisma.job.deleteMany();

    // Create a test job
    const job = await prisma.job.create({
      data: { title: "Test Job", status: "OPEN" },
    });
    jobId = job.id;
  });

  describe("GET /api/jobs/[id]/form", () => {
    it("returns 404 when no form exists", async () => {
      const { GET } = await import("@/app/api/jobs/[id]/form/route");
      const req = new NextRequest(`http://localhost/api/jobs/${jobId}/form`);
      const res = await GET(req, { params: Promise.resolve({ id: jobId }) });
      expect(res.status).toBe(404);
    });

    it("returns the form with questions when it exists", async () => {
      const { prisma } = await import("@/lib/prisma");
      const form = await prisma.screeningForm.create({
        data: { jobId, title: "My Form" },
      });
      await prisma.formQuestion.createMany({
        data: [
          { formId: form.id, order: 1, text: "Q1", required: true },
          { formId: form.id, order: 2, text: "Q2", required: false },
        ],
      });

      const { GET } = await import("@/app/api/jobs/[id]/form/route");
      const req = new NextRequest(`http://localhost/api/jobs/${jobId}/form`);
      const res = await GET(req, { params: Promise.resolve({ id: jobId }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.title).toBe("My Form");
      expect(json.data.questions).toHaveLength(2);
      expect(json.data.questions[0].text).toBe("Q1");
    });
  });

  describe("POST /api/jobs/[id]/form", () => {
    it("creates a screening form for a job", async () => {
      const { POST } = await import("@/app/api/jobs/[id]/form/route");
      const req = new NextRequest(`http://localhost/api/jobs/${jobId}/form`, {
        method: "POST",
        body: JSON.stringify({ title: "Screening Questions" }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req, { params: Promise.resolve({ id: jobId }) });
      expect(res.status).toBe(201);

      const json = await res.json();
      expect(json.data.title).toBe("Screening Questions");
      expect(json.data.jobId).toBe(jobId);
    });

    it("returns 409 when a form already exists", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.screeningForm.create({ data: { jobId, title: "Existing" } });

      const { POST } = await import("@/app/api/jobs/[id]/form/route");
      const req = new NextRequest(`http://localhost/api/jobs/${jobId}/form`, {
        method: "POST",
        body: JSON.stringify({}),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req, { params: Promise.resolve({ id: jobId }) });
      expect(res.status).toBe(409);
    });

    it("returns 404 for non-existent job", async () => {
      const { POST } = await import("@/app/api/jobs/[id]/form/route");
      const req = new NextRequest("http://localhost/api/jobs/nonexistent/form", {
        method: "POST",
        body: JSON.stringify({}),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req, { params: Promise.resolve({ id: "nonexistent" }) });
      expect(res.status).toBe(404);
    });
  });

  describe("Form questions API", () => {
    let formId: string;

    beforeEach(async () => {
      const { prisma } = await import("@/lib/prisma");
      const form = await prisma.screeningForm.create({
        data: { jobId, title: "Test Form" },
      });
      formId = form.id;
    });

    it("POST /api/forms/[id]/questions — adds a question", async () => {
      const { POST } = await import("@/app/api/forms/[id]/questions/route");
      const req = new NextRequest(`http://localhost/api/forms/${formId}/questions`, {
        method: "POST",
        body: JSON.stringify({ text: "What is your motivation?", required: true }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req, { params: Promise.resolve({ id: formId }) });
      expect(res.status).toBe(201);

      const json = await res.json();
      expect(json.data.text).toBe("What is your motivation?");
      expect(json.data.required).toBe(true);
      expect(json.data.order).toBe(1);
    });

    it("POST auto-increments order", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.formQuestion.create({ data: { formId, order: 1, text: "Q1" } });

      const { POST } = await import("@/app/api/forms/[id]/questions/route");
      const req = new NextRequest(`http://localhost/api/forms/${formId}/questions`, {
        method: "POST",
        body: JSON.stringify({ text: "Q2" }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req, { params: Promise.resolve({ id: formId }) });
      const json = await res.json();
      expect(json.data.order).toBe(2);
    });

    it("GET /api/forms/[id]/questions — lists questions ordered", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.formQuestion.createMany({
        data: [
          { formId, order: 2, text: "B" },
          { formId, order: 1, text: "A" },
        ],
      });

      const { GET } = await import("@/app/api/forms/[id]/questions/route");
      const req = new NextRequest(`http://localhost/api/forms/${formId}/questions`);
      const res = await GET(req, { params: Promise.resolve({ id: formId }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data[0].text).toBe("A");
      expect(json.data[1].text).toBe("B");
    });

    it("PUT /api/forms/[id]/questions/[qid] — updates question", async () => {
      const { prisma } = await import("@/lib/prisma");
      const q = await prisma.formQuestion.create({
        data: { formId, order: 1, text: "Original" },
      });

      const { PUT } = await import("@/app/api/forms/[id]/questions/[qid]/route");
      const req = new NextRequest(
        `http://localhost/api/forms/${formId}/questions/${q.id}`,
        {
          method: "PUT",
          body: JSON.stringify({ text: "Updated", required: true }),
          headers: { "Content-Type": "application/json" },
        }
      );
      const res = await PUT(req, {
        params: Promise.resolve({ id: formId, qid: q.id }),
      });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.text).toBe("Updated");
      expect(json.data.required).toBe(true);
    });

    it("DELETE /api/forms/[id]/questions/[qid] — deletes and compacts order", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.formQuestion.createMany({
        data: [
          { formId, order: 1, text: "Q1" },
          { formId, order: 2, text: "Q2" },
          { formId, order: 3, text: "Q3" },
        ],
      });
      const q2 = await prisma.formQuestion.findFirst({
        where: { formId, text: "Q2" },
      });

      const { DELETE } = await import("@/app/api/forms/[id]/questions/[qid]/route");
      const req = new NextRequest(
        `http://localhost/api/forms/${formId}/questions/${q2!.id}`,
        { method: "DELETE" }
      );
      const res = await DELETE(req, {
        params: Promise.resolve({ id: formId, qid: q2!.id }),
      });
      expect(res.status).toBe(204);

      const remaining = await prisma.formQuestion.findMany({
        where: { formId },
        orderBy: { order: "asc" },
      });
      expect(remaining).toHaveLength(2);
      expect(remaining[0].order).toBe(1);
      expect(remaining[1].order).toBe(2);
      expect(remaining.map((q) => q.text)).toEqual(["Q1", "Q3"]);
    });
  });

  describe("PUT /api/forms/[id]", () => {
    it("updates form metadata", async () => {
      const { prisma } = await import("@/lib/prisma");
      const form = await prisma.screeningForm.create({
        data: { jobId, title: "Old Title" },
      });

      const { PUT } = await import("@/app/api/forms/[id]/route");
      const req = new NextRequest(`http://localhost/api/forms/${form.id}`, {
        method: "PUT",
        body: JSON.stringify({ title: "New Title", isActive: false }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await PUT(req, { params: Promise.resolve({ id: form.id }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.title).toBe("New Title");
      expect(json.data.isActive).toBe(false);
    });
  });
});
