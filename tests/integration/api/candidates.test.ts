import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import path from "path";
import fs from "fs";

// Mock requireAdmin
vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

// Mock the LLM client so no real API calls are made
vi.mock("@/lib/ai/client", () => ({
  llmClient: {
    chat: vi.fn().mockResolvedValue({
      content: JSON.stringify({
        firstName: "Jane",
        lastName: "Smith",
        email: "jane@example.com",
        phone: "+1234567890",
        linkedinUrl: null,
        location: "New York, NY",
        currentTitle: "Software Engineer",
        summary: "Experienced software engineer with 3+ years building scalable web applications.",
        skills: ["TypeScript", "React", "Node.js"],
        totalExperienceYears: 3.5,
        experienceEntries: [
          {
            company: "TechCo",
            title: "Software Engineer",
            startDate: "2021-01",
            endDate: null,
            description: "Built web apps",
          },
        ],
        educationEntries: [
          {
            institution: "State University",
            degree: "Bachelor of Science",
            field: "Computer Science",
            graduationYear: 2020,
          },
        ],
        educationLevel: "BACHELOR",
      }),
      usage: { promptTokens: 200, completionTokens: 300 },
    }),
  },
  renderPrompt: vi.fn((template: string, vars: Record<string, string>) =>
    template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "")
  ),
}));

// Mock fs.readFileSync for prompt files
vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs")>();
  return {
    ...actual,
    readFileSync: vi.fn((filePath: unknown) => {
      if (typeof filePath === "string" && filePath.includes("prompts")) {
        return "Mock prompt {{resume_text}} {{required_skills}} {{candidate_skills}}";
      }
      return actual.readFileSync(filePath as string);
    }),
    existsSync: actual.existsSync,
    mkdirSync: actual.mkdirSync,
    writeFileSync: actual.writeFileSync,
    unlinkSync: actual.unlinkSync,
  };
});

// Create a minimal PDF buffer for testing
function createTestPdfBuffer(): Buffer {
  // Minimal valid PDF that pdf-parse can handle
  const pdfContent = `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]
/Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>
endobj
4 0 obj
<< /Length 44 >>
stream
BT /F1 12 Tf 100 700 Td (Jane Smith Resume) Tj ET
endstream
endobj
5 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000266 00000 n 
0000000360 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
441
%%EOF`;
  return Buffer.from(pdfContent);
}

describe("Candidates API integration tests", () => {
  let jobId: string;

  beforeEach(async () => {
    const { prisma } = await import("@/lib/prisma");
    await prisma.emailLog.deleteMany();
    await prisma.stageHistory.deleteMany();
    await prisma.applicationScore.deleteMany();
    await prisma.application.deleteMany();
    await prisma.candidateProfile.deleteMany();
    await prisma.candidate.deleteMany();
    await prisma.scoringCriteria.deleteMany();
    await prisma.job.deleteMany();

    // Create a test job
    const job = await prisma.job.create({
      data: {
        title: "Software Engineer",
        description: "Build great software",
        status: "OPEN",
        scoringCriteria: {
          create: {
            requiredSkills: '["TypeScript"]',
            preferredSkills: '["React"]',
          },
        },
      },
    });
    jobId = job.id;
  });

  describe("POST /api/candidates", () => {
    it("ingests a candidate with resume", async () => {
      const { POST } = await import("@/app/api/candidates/route");

      const pdfBuffer = createTestPdfBuffer();
      const file = new File([pdfBuffer.buffer as ArrayBuffer], "resume.pdf", { type: "application/pdf" });

      const fd = new FormData();
      fd.append("resume", file);
      fd.append("jobId", jobId);
      fd.append("firstName", "Jane");
      fd.append("lastName", "Smith");
      fd.append("email", "jane.smith@example.com");

      const req = new NextRequest("http://localhost/api/candidates", {
        method: "POST",
        body: fd,
      });

      const res = await POST(req);
      expect(res.status).toBe(201);

      const json = await res.json();
      expect(json.data).toBeDefined();
      expect(json.data.candidateId).toBeDefined();
      expect(json.data.jobId).toBe(jobId);
      expect(json.data.stage).toBe("APPLIED");
    });

    it("returns 409 if candidate+job already exists", async () => {
      const { prisma } = await import("@/lib/prisma");
      const candidate = await prisma.candidate.create({
        data: { firstName: "Jane", lastName: "Smith", email: "duplicate@example.com" },
      });
      await prisma.application.create({
        data: { candidateId: candidate.id, jobId, stage: "APPLIED" },
      });

      const { POST } = await import("@/app/api/candidates/route");
      const pdfBuffer = createTestPdfBuffer();
      const file = new File([pdfBuffer.buffer as ArrayBuffer], "resume.pdf", { type: "application/pdf" });
      const fd = new FormData();
      fd.append("resume", file);
      fd.append("jobId", jobId);
      fd.append("firstName", "Jane");
      fd.append("lastName", "Smith");
      fd.append("email", "duplicate@example.com");

      const req = new NextRequest("http://localhost/api/candidates", {
        method: "POST",
        body: fd,
      });

      const res = await POST(req);
      expect(res.status).toBe(409);
    });

    it("returns 422 if no resume file", async () => {
      const { POST } = await import("@/app/api/candidates/route");
      const fd = new FormData();
      fd.append("jobId", jobId);
      fd.append("firstName", "Jane");
      fd.append("lastName", "Smith");
      fd.append("email", "jane@example.com");

      const req = new NextRequest("http://localhost/api/candidates", {
        method: "POST",
        body: fd,
      });

      const res = await POST(req);
      expect(res.status).toBe(422);
    });

    it("returns 422 for unsupported file type", async () => {
      const { POST } = await import("@/app/api/candidates/route");
      const file = new File(["content"], "resume.txt", { type: "text/plain" });
      const fd = new FormData();
      fd.append("resume", file);
      fd.append("jobId", jobId);
      fd.append("firstName", "Jane");
      fd.append("lastName", "Smith");
      fd.append("email", "jane@example.com");

      const req = new NextRequest("http://localhost/api/candidates", {
        method: "POST",
        body: fd,
      });

      const res = await POST(req);
      expect(res.status).toBe(422);
    });
  });

  describe("GET /api/candidates/[id]", () => {
    it("returns a candidate with their profile and applications", async () => {
      const { prisma } = await import("@/lib/prisma");
      const candidate = await prisma.candidate.create({
        data: {
          firstName: "Test",
          lastName: "User",
          email: "testuser@example.com",
          profile: {
            create: {
              skills: '["TypeScript"]',
              totalExperienceYears: 3,
              experienceEntries: "[]",
              educationEntries: "[]",
              educationLevel: "BACHELOR",
            },
          },
        },
      });

      const { GET } = await import("@/app/api/candidates/[id]/route");
      const req = new NextRequest(`http://localhost/api/candidates/${candidate.id}`);
      const res = await GET(req, { params: Promise.resolve({ id: candidate.id }) });
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.id).toBe(candidate.id);
      expect(json.data.profile).toBeDefined();
      expect(Array.isArray(json.data.profile.skills)).toBe(true);
    });

    it("returns 404 for non-existent candidate", async () => {
      const { GET } = await import("@/app/api/candidates/[id]/route");
      const req = new NextRequest("http://localhost/api/candidates/nonexistent");
      const res = await GET(req, { params: Promise.resolve({ id: "nonexistent" }) });
      expect(res.status).toBe(404);
    });
  });

  describe("GET /api/candidates", () => {
    it("returns paginated list of candidates", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.candidate.createMany({
        data: [
          { firstName: "Alice", lastName: "A", email: "alice@test.com" },
          { firstName: "Bob", lastName: "B", email: "bob@test.com" },
        ],
      });

      const { GET } = await import("@/app/api/candidates/route");
      const req = new NextRequest("http://localhost/api/candidates?page=1&pageSize=10");
      const res = await GET(req);
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.candidates).toBeDefined();
      expect(json.data.total).toBeGreaterThanOrEqual(2);
      expect(json.data.page).toBe(1);
    });
  });
});
