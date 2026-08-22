import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock requireAdmin to always return an admin session for integration tests
vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

describe("Jobs API integration tests", () => {
  let jobId: string;

  beforeEach(async () => {
    // Clean up jobs before each test
    const { prisma } = await import("@/lib/prisma");
    await prisma.scoringCriteria.deleteMany();
    await prisma.application.deleteMany();
    await prisma.job.deleteMany();
  });

  describe("POST /api/jobs", () => {
    it("creates a job and auto-creates ScoringCriteria with defaults", async () => {
      const { POST } = await import("@/app/api/jobs/route");
      const req = new NextRequest("http://localhost/api/jobs", {
        method: "POST",
        body: JSON.stringify({ title: "Software Engineer", description: "Build things" }),
        headers: { "Content-Type": "application/json" },
      });

      const res = await POST(req);
      expect(res.status).toBe(201);

      const json = await res.json();
      expect(json.data).toBeDefined();
      expect(json.data.title).toBe("Software Engineer");
      expect(json.data.status).toBe("OPEN");
      expect(json.data.scoringCriteria).toBeDefined();
      expect(json.data.scoringCriteria.skillsWeight).toBe(0.3);
      expect(json.data.scoringCriteria.experienceWeight).toBe(0.25);
      expect(json.data.scoringCriteria.educationWeight).toBe(0.2);
      expect(json.data.scoringCriteria.relevanceWeight).toBe(0.25);

      jobId = json.data.id;
    });

    it("returns 422 if title is missing", async () => {
      const { POST } = await import("@/app/api/jobs/route");
      const req = new NextRequest("http://localhost/api/jobs", {
        method: "POST",
        body: JSON.stringify({ description: "No title" }),
        headers: { "Content-Type": "application/json" },
      });

      const res = await POST(req);
      expect(res.status).toBe(422);
    });
  });

  describe("GET /api/jobs", () => {
    it("returns a list of jobs", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.job.create({
        data: {
          title: "Test Job",
          status: "OPEN",
          scoringCriteria: { create: { requiredSkills: "[]", preferredSkills: "[]" } },
        },
      });

      const { GET } = await import("@/app/api/jobs/route");
      const req = new NextRequest("http://localhost/api/jobs");
      const res = await GET(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(Array.isArray(json.data)).toBe(true);
      expect(json.data.length).toBeGreaterThan(0);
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
      const req = new NextRequest("http://localhost/api/jobs?status=OPEN");
      const res = await GET(req);
      const json = await res.json();
      expect(json.data.every((j: { status: string }) => j.status === "OPEN")).toBe(true);
    });
  });

  describe("GET /api/jobs/[id]", () => {
    it("returns the job with scoringCriteria", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({
        data: {
          title: "Test Job",
          status: "OPEN",
          scoringCriteria: { create: { requiredSkills: "[]", preferredSkills: "[]" } },
        },
      });

      const { GET } = await import("@/app/api/jobs/[id]/route");
      const req = new NextRequest(`http://localhost/api/jobs/${job.id}`);
      const res = await GET(req, { params: Promise.resolve({ id: job.id }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.id).toBe(job.id);
      expect(json.data.scoringCriteria).toBeDefined();
    });

    it("returns 404 for non-existent job", async () => {
      const { GET } = await import("@/app/api/jobs/[id]/route");
      const req = new NextRequest("http://localhost/api/jobs/nonexistent");
      const res = await GET(req, { params: Promise.resolve({ id: "nonexistent" }) });
      expect(res.status).toBe(404);
    });
  });

  describe("PUT /api/jobs/[id]", () => {
    it("updates a job", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({
        data: { title: "Old Title", status: "OPEN" },
      });

      const { PUT } = await import("@/app/api/jobs/[id]/route");
      const req = new NextRequest(`http://localhost/api/jobs/${job.id}`, {
        method: "PUT",
        body: JSON.stringify({ title: "New Title", status: "CLOSED" }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await PUT(req, { params: Promise.resolve({ id: job.id }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.title).toBe("New Title");
      expect(json.data.status).toBe("CLOSED");
    });
  });

  describe("DELETE /api/jobs/[id]", () => {
    it("archives a job (sets status=ARCHIVED)", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({
        data: { title: "To Archive", status: "OPEN" },
      });

      const { DELETE } = await import("@/app/api/jobs/[id]/route");
      const req = new NextRequest(`http://localhost/api/jobs/${job.id}`, { method: "DELETE" });
      const res = await DELETE(req, { params: Promise.resolve({ id: job.id }) });
      expect(res.status).toBe(200);

      const updated = await prisma.job.findUnique({ where: { id: job.id } });
      expect(updated?.status).toBe("ARCHIVED");
    });
  });

  describe("PUT /api/jobs/[id]/scoring", () => {
    it("upserts scoring criteria", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({
        data: { title: "Scoring Test", status: "OPEN" },
      });

      const { PUT } = await import("@/app/api/jobs/[id]/scoring/route");
      const req = new NextRequest(`http://localhost/api/jobs/${job.id}/scoring`, {
        method: "PUT",
        body: JSON.stringify({
          skillsWeight: 0.4,
          experienceWeight: 0.3,
          educationWeight: 0.1,
          relevanceWeight: 0.2,
          requiredSkills: ["TypeScript"],
          preferredSkills: ["React"],
          minExperienceYears: 2,
          minEducationLevel: "BACHELOR",
        }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await PUT(req, { params: Promise.resolve({ id: job.id }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.skillsWeight).toBe(0.4);
      expect(json.data.requiredSkills).toEqual(["TypeScript"]);
    });

    it("rejects if weights do not sum to 1.0", async () => {
      const { prisma } = await import("@/lib/prisma");
      const job = await prisma.job.create({
        data: { title: "Weight Test", status: "OPEN" },
      });

      const { PUT } = await import("@/app/api/jobs/[id]/scoring/route");
      const req = new NextRequest(`http://localhost/api/jobs/${job.id}/scoring`, {
        method: "PUT",
        body: JSON.stringify({
          skillsWeight: 0.5,
          experienceWeight: 0.5,
          educationWeight: 0.5,
          relevanceWeight: 0.5,
        }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await PUT(req, { params: Promise.resolve({ id: job.id }) });
      expect(res.status).toBe(422);
    });
  });
});
