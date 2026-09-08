import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock auth
vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

// Mock nodemailer-mock for testing email sending
vi.mock("nodemailer", async () => {
  const mock = await import("nodemailer-mock");
  return {
    default: {
      createTransport: mock.createTransport,
    },
    createTransport: mock.createTransport,
  };
});

describe("Email API integration tests", () => {
  let applicationId: string;

  beforeEach(async () => {
    const { prisma } = await import("@/lib/prisma");
    const { ensureDefaultTemplates } = await import("@/lib/email/default-templates");
    const mock = await import("nodemailer-mock");
    mock.mock.reset();

    await prisma.emailLog.deleteMany();
    await prisma.stageHistory.deleteMany();
    await prisma.application.deleteMany();
    await prisma.candidate.deleteMany();
    await prisma.job.deleteMany();
    await prisma.emailTemplate.deleteMany();
    await prisma.orgSettings.deleteMany();

    // Seed org settings with SMTP config
    await prisma.orgSettings.create({
      data: {
        id: "singleton",
        name: "Test Org",
        smtpHost: "smtp.example.com",
        smtpPort: 587,
        smtpUser: "test@example.com",
        smtpPass: "testpass",
        smtpFromName: "Test ATS",
        smtpFromEmail: "ats@example.com",
      },
    });

    await ensureDefaultTemplates(prisma);

    const job = await prisma.job.create({
      data: { title: "Engineer", status: "OPEN", screeningFormUrl: "https://forms.gle/abc" },
    });
    const candidate = await prisma.candidate.create({
      data: { firstName: "Alice", lastName: "Smith", email: "alice@example.com" },
    });
    const app = await prisma.application.create({
      data: { candidateId: candidate.id, jobId: job.id, stage: "NEW" },
    });
    applicationId = app.id;
  });

  describe("GET /api/email-templates", () => {
    it("returns all six templates", async () => {
      const { GET } = await import("@/app/api/email-templates/route");
      const req = new NextRequest("http://localhost/api/email-templates");
      const res = await GET(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(Array.isArray(json.data)).toBe(true);
      expect(json.data.length).toBe(6);
      const types = json.data.map((t: { type: string }) => t.type);
      expect(types).toContain("SCREENING");
      expect(types).toContain("SHORTLIST");
      expect(types).not.toContain("APPLICATION_RECEIVED");
    });

    it("seeds default templates if none exist", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.emailTemplate.deleteMany();

      const { GET } = await import("@/app/api/email-templates/route");
      const req = new NextRequest("http://localhost/api/email-templates");
      const res = await GET(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.length).toBe(6);
      expect(await prisma.emailTemplate.count()).toBe(6);
    });
  });

  describe("GET /api/email-templates/[id]", () => {
    it("returns a single template", async () => {
      const { prisma } = await import("@/lib/prisma");
      const template = await prisma.emailTemplate.findFirst({
        where: { type: "SCREENING" },
      });

      const { GET } = await import("@/app/api/email-templates/[id]/route");
      const req = new NextRequest(`http://localhost/api/email-templates/${template!.id}`);
      const res = await GET(req, { params: Promise.resolve({ id: template!.id }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.type).toBe("SCREENING");
      expect(json.data.variables).toHaveLength(7);
    });

    it("returns 404 for unknown id", async () => {
      const { GET } = await import("@/app/api/email-templates/[id]/route");
      const req = new NextRequest("http://localhost/api/email-templates/nonexistent");
      const res = await GET(req, { params: Promise.resolve({ id: "nonexistent" }) });
      expect(res.status).toBe(404);
    });
  });

  describe("PUT /api/email-templates/[id]", () => {
    it("updates subject and body", async () => {
      const { prisma } = await import("@/lib/prisma");
      const template = await prisma.emailTemplate.findFirst({
        where: { type: "REJECTION_PRE_INTERVIEW" },
      });

      const { PUT } = await import("@/app/api/email-templates/[id]/route");
      const req = new NextRequest(`http://localhost/api/email-templates/${template!.id}`, {
        method: "PUT",
        body: JSON.stringify({ subject: "New subject {{role_title}}", body: "<p>Updated</p>" }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await PUT(req, { params: Promise.resolve({ id: template!.id }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.subject).toBe("New subject {{role_title}}");
      expect(json.data.body).toBe("<p>Updated</p>");
    });

    it("rejects an empty body with 422", async () => {
      const { prisma } = await import("@/lib/prisma");
      const template = await prisma.emailTemplate.findFirst({ where: { type: "SHORTLIST" } });
      const { PUT } = await import("@/app/api/email-templates/[id]/route");
      const req = new NextRequest(`http://localhost/api/email-templates/${template!.id}`, {
        method: "PUT",
        body: JSON.stringify({ body: "" }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await PUT(req, { params: Promise.resolve({ id: template!.id }) });
      expect(res.status).toBe(422);
    });
  });

  describe("POST /api/email/send", () => {
    it("sends a SCREENING email and returns the action result", async () => {
      const { POST } = await import("@/app/api/email/send/route");
      const req = new NextRequest("http://localhost/api/email/send", {
        method: "POST",
        body: JSON.stringify({ applicationId, type: "SCREENING" }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.ok).toBe(true);
      expect(json.data.resolvedType).toBe("SCREENING");
      expect(json.data.stage).toBe("SCREENING_SENT");
    });

    it("returns 404 for unknown applicationId", async () => {
      const { POST } = await import("@/app/api/email/send/route");
      const req = new NextRequest("http://localhost/api/email/send", {
        method: "POST",
        body: JSON.stringify({ applicationId: "nonexistent", type: "SCREENING" }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req);
      expect(res.status).toBe(404);
    });

    it("rejects the removed APPLICATION_RECEIVED type with 422", async () => {
      const { POST } = await import("@/app/api/email/send/route");
      const req = new NextRequest("http://localhost/api/email/send", {
        method: "POST",
        body: JSON.stringify({ applicationId, type: "APPLICATION_RECEIVED" }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req);
      expect(res.status).toBe(422);
    });

    it("creates an EmailLog entry after sending", async () => {
      const { POST } = await import("@/app/api/email/send/route");
      const req = new NextRequest("http://localhost/api/email/send", {
        method: "POST",
        body: JSON.stringify({ applicationId, type: "SCREENING" }),
        headers: { "Content-Type": "application/json" },
      });
      await POST(req);

      const { prisma } = await import("@/lib/prisma");
      const logs = await prisma.emailLog.findMany({ where: { applicationId } });
      expect(logs.length).toBe(1);
      expect(logs[0].type).toBe("SCREENING");
      expect(logs[0].status).toBe("SENT");
    });
  });
});
