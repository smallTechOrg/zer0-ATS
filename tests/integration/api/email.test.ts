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

    // Seed email templates
    await prisma.emailTemplate.createMany({
      data: [
        {
          type: "APPLICATION_RECEIVED",
          name: "Application Received",
          subject: "We received your application for {{role_title}}",
          body: "<p>Hi {{candidate_name}}, thank you for applying for {{role_title}}. Form link: {{form_link}}</p>",
        },
        {
          type: "SHORTLIST",
          name: "Shortlist",
          subject: "Shortlisted for {{role_title}}",
          body: "<p>Hi {{candidate_name}}, you are shortlisted! Calendly: {{calendly_link}}</p>",
        },
      ],
    });

    const job = await prisma.job.create({ data: { title: "Engineer", status: "OPEN" } });
    const candidate = await prisma.candidate.create({
      data: { firstName: "Alice", lastName: "Smith", email: "alice@example.com" },
    });
    const app = await prisma.application.create({
      data: { candidateId: candidate.id, jobId: job.id, stage: "APPLIED" },
    });
    applicationId = app.id;
  });

  describe("GET /api/email-templates", () => {
    it("returns both templates", async () => {
      const { GET } = await import("@/app/api/email-templates/route");
      const req = new NextRequest("http://localhost/api/email-templates");
      const res = await GET(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(Array.isArray(json.data)).toBe(true);
      expect(json.data.length).toBeGreaterThanOrEqual(2);
      const types = json.data.map((t: { type: string }) => t.type);
      expect(types).toContain("APPLICATION_RECEIVED");
      expect(types).toContain("SHORTLIST");
    });

    it("seeds default templates if none exist", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.emailTemplate.deleteMany();

      const { GET } = await import("@/app/api/email-templates/route");
      const req = new NextRequest("http://localhost/api/email-templates");
      const res = await GET(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.length).toBe(2);
    });
  });

  describe("GET /api/email-templates/[id]", () => {
    it("returns a single template", async () => {
      const { prisma } = await import("@/lib/prisma");
      const template = await prisma.emailTemplate.findFirst({
        where: { type: "APPLICATION_RECEIVED" },
      });

      const { GET } = await import("@/app/api/email-templates/[id]/route");
      const req = new NextRequest(`http://localhost/api/email-templates/${template!.id}`);
      const res = await GET(req, { params: Promise.resolve({ id: template!.id }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.type).toBe("APPLICATION_RECEIVED");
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
        where: { type: "APPLICATION_RECEIVED" },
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
  });

  describe("POST /api/email/send", () => {
    it("queues an email and returns success", async () => {
      const { POST } = await import("@/app/api/email/send/route");
      const req = new NextRequest("http://localhost/api/email/send", {
        method: "POST",
        body: JSON.stringify({ applicationId, type: "APPLICATION_RECEIVED" }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.message).toBe("Email queued");
    });

    it("returns 404 for unknown applicationId", async () => {
      const { POST } = await import("@/app/api/email/send/route");
      const req = new NextRequest("http://localhost/api/email/send", {
        method: "POST",
        body: JSON.stringify({ applicationId: "nonexistent", type: "APPLICATION_RECEIVED" }),
        headers: { "Content-Type": "application/json" },
      });
      const res = await POST(req);
      expect(res.status).toBe(404);
    });

    it("creates an EmailLog entry after sending", async () => {
      const { POST } = await import("@/app/api/email/send/route");
      const req = new NextRequest("http://localhost/api/email/send", {
        method: "POST",
        body: JSON.stringify({ applicationId, type: "APPLICATION_RECEIVED" }),
        headers: { "Content-Type": "application/json" },
      });
      await POST(req);

      const { prisma } = await import("@/lib/prisma");
      const logs = await prisma.emailLog.findMany({ where: { applicationId } });
      expect(logs.length).toBeGreaterThan(0);
      expect(logs[0].type).toBe("APPLICATION_RECEIVED");
    });
  });
});
