import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock requireAdmin
vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

// Mock the action-email layer (P4-3) so ingest never touches SMTP.
vi.mock("@/lib/email/actions", () => {
  class EmailActionError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  }
  return {
    EmailActionError,
    sendActionEmail: vi.fn().mockResolvedValue({
      ok: true,
      emailLogId: "mock-log",
      resolvedType: "SCREENING",
      stage: "SCREENING_SENT",
    }),
  };
});

// Mock the LLM client so no real API calls are made (Phase 4 ParsedResume shape).
vi.mock("@/lib/ai/client", () => ({
  llmClient: {
    chat: vi.fn().mockResolvedValue({
      content: JSON.stringify({
        firstName: "Jane",
        lastName: "Smith",
        email: "jane@example.com",
        phone: "+1234567890",
        linkedinUrl: null,
        githubUrl: null,
        location: "New York, NY",
        currentTitle: "Software Engineer",
        currentEmployer: "TechCo",
        summary: "Experienced software engineer with 3+ years building scalable web applications.",
        skills: ["TypeScript", "React", "Node.js"],
        programmingLanguages: ["TypeScript"],
        frameworksTools: ["React", "Node.js"],
        certifications: [],
        notableProjects: [],
        totalExperienceYears: 3.5,
        relevantExperienceYears: 3,
        experienceLevel: "MID_LEVEL",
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
        degree: "Bachelor of Science",
        fieldOfStudy: "Computer Science",
        institution: "State University",
        graduationYear: 2020,
        cgpa: null,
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

function buildUploadRequest(
  jobId: string,
  fields: Record<string, string> = {}
): NextRequest {
  const pdfBuffer = createTestPdfBuffer();
  const file = new File([pdfBuffer.buffer as ArrayBuffer], "resume.pdf", {
    type: "application/pdf",
  });
  const fd = new FormData();
  fd.append("resume", file);
  fd.append("jobId", jobId);
  fd.append("firstName", fields.firstName ?? "Jane");
  fd.append("lastName", fields.lastName ?? "Smith");
  fd.append("email", fields.email ?? "jane.smith@example.com");
  for (const [k, v] of Object.entries(fields)) {
    if (!["firstName", "lastName", "email"].includes(k)) fd.append(k, v);
  }
  return new NextRequest("http://localhost/api/candidates", { method: "POST", body: fd });
}

describe("Candidates API integration tests", () => {
  let jobId: string;

  beforeEach(async () => {
    const { prisma } = await import("@/lib/prisma");
    const { sendActionEmail } = await import("@/lib/email/actions");
    vi.mocked(sendActionEmail).mockClear();

    await prisma.emailLog.deleteMany();
    await prisma.stageHistory.deleteMany();
    await prisma.applicationScore.deleteMany();
    await prisma.application.deleteMany();
    await prisma.candidateProfile.deleteMany();
    await prisma.candidate.deleteMany();
    await prisma.scoringCriteria.deleteMany();
    await prisma.job.deleteMany();
    await prisma.orgSettings.deleteMany();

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
    it("ingests a candidate at stage NEW and sends no email by default", async () => {
      const { POST } = await import("@/app/api/candidates/route");
      const { prisma } = await import("@/lib/prisma");
      const { sendActionEmail } = await import("@/lib/email/actions");

      const res = await POST(buildUploadRequest(jobId));
      expect(res.status).toBe(201);

      const json = await res.json();
      expect(json.data.application).toBeDefined();
      expect(json.data.application.candidateId).toBeDefined();
      expect(json.data.application.jobId).toBe(jobId);
      expect(json.data.application.stage).toBe("NEW");
      expect(json.data.application.appliedAt).toBeDefined();
      expect(Array.isArray(json.data.warnings)).toBe(true);
      expect(json.data.screeningEmail).toEqual({ status: "SKIPPED" });
      // P5: nothing is pushed to the tracker sheet at ingest time
      expect(json.data.sheet).toEqual({ status: "NOT_YET_PUSHED" });
      // local storage: no Drive file ids
      expect(json.data.application.candidate.resumeDriveFileId).toBeNull();

      // StageHistory null → NEW
      const history = json.data.application.stageHistory;
      expect(history).toHaveLength(1);
      expect(history[0].fromStage).toBeNull();
      expect(history[0].toStage).toBe("NEW");

      // Profile parsed via mocked LLM and JSON-parsed in the response
      expect(json.data.application.candidate.profile).toBeDefined();
      expect(Array.isArray(json.data.application.candidate.profile.skills)).toBe(true);

      expect(await prisma.emailLog.count()).toBe(0);
      expect(sendActionEmail).not.toHaveBeenCalled();
    });

    it("sends the SCREENING email when autoSendScreeningOnCreate is on", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.orgSettings.upsert({
        where: { id: "singleton" },
        create: { id: "singleton", autoSendScreeningOnCreate: true },
        update: { autoSendScreeningOnCreate: true },
      });

      const { POST } = await import("@/app/api/candidates/route");
      const { sendActionEmail } = await import("@/lib/email/actions");

      const res = await POST(buildUploadRequest(jobId, { email: "auto@example.com" }));
      expect(res.status).toBe(201);
      const json = await res.json();

      expect(sendActionEmail).toHaveBeenCalledTimes(1);
      expect(sendActionEmail).toHaveBeenCalledWith(json.data.application.id, "SCREENING");
      expect(json.data.screeningEmail.status).toBe("SENT");
    });

    it("reports FAILED (still 201) when the auto screening email throws", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.orgSettings.upsert({
        where: { id: "singleton" },
        create: { id: "singleton", autoSendScreeningOnCreate: true },
        update: { autoSendScreeningOnCreate: true },
      });
      const { sendActionEmail, EmailActionError } = await import("@/lib/email/actions");
      vi.mocked(sendActionEmail).mockRejectedValueOnce(
        new EmailActionError("FORM_URL_NOT_CONFIGURED", "Job has no screening form URL")
      );

      const { POST } = await import("@/app/api/candidates/route");
      const res = await POST(buildUploadRequest(jobId, { email: "fail@example.com" }));
      expect(res.status).toBe(201);
      const json = await res.json();
      expect(json.data.screeningEmail.status).toBe("FAILED");
      expect(json.data.screeningEmail.error).toContain("screening form");
      expect(json.data.application.stage).toBe("NEW");
    });

    it("normalises email and stores githubUrl and location", async () => {
      const { POST } = await import("@/app/api/candidates/route");
      const { prisma } = await import("@/lib/prisma");

      const res = await POST(
        buildUploadRequest(jobId, {
          email: " Foo@Bar.COM ",
          githubUrl: "https://github.com/foo",
          location: "Bengaluru",
        })
      );
      expect(res.status).toBe(201);

      const candidate = await prisma.candidate.findUnique({ where: { email: "foo@bar.com" } });
      expect(candidate).not.toBeNull();
      expect(candidate?.githubUrl).toBe("https://github.com/foo");
      expect(candidate?.location).toBe("Bengaluru");
      expect(await prisma.candidate.count()).toBe(1);
    });

    it("returns 409 if candidate+job already exists (case-insensitive email)", async () => {
      const { prisma } = await import("@/lib/prisma");
      const candidate = await prisma.candidate.create({
        data: { firstName: "Jane", lastName: "Smith", email: "duplicate@example.com" },
      });
      await prisma.application.create({
        data: { candidateId: candidate.id, jobId, stage: "NEW" },
      });

      const { POST } = await import("@/app/api/candidates/route");
      const res = await POST(buildUploadRequest(jobId, { email: "Duplicate@Example.com" }));
      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.error.code).toBe("CONFLICT");
    });

    it("returns 404 for an unknown job", async () => {
      const { POST } = await import("@/app/api/candidates/route");
      const res = await POST(buildUploadRequest("nonexistent-job"));
      expect(res.status).toBe(404);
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
      const json = await res.json();
      expect(json.error.code).toBe("VALIDATION_ERROR");
    });

    it("returns 400 UNSUPPORTED_FILE_TYPE for unsupported file type", async () => {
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
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error.code).toBe("UNSUPPORTED_FILE_TYPE");
    });
  });

  describe("POST /api/candidates/import", () => {
    function buildCsvRequest(csv: string): NextRequest {
      const fd = new FormData();
      fd.append("csv", new File([csv], "import.csv", { type: "text/csv" }));
      fd.append("jobId", jobId);
      return new NextRequest("http://localhost/api/candidates/import", {
        method: "POST",
        body: fd,
      });
    }

    it("creates rows at NEW with githubUrl/location and no email", async () => {
      const { POST } = await import("@/app/api/candidates/import/route");
      const { prisma } = await import("@/lib/prisma");
      const { sendActionEmail } = await import("@/lib/email/actions");

      const csv = [
        "firstName,lastName,email,phone,linkedinUrl,githubUrl,location",
        "Ann,Lee, ANN@Example.com ,+91 99999,https://linkedin.com/in/ann,https://github.com/ann,Pune",
        "Bob,Ray,bob@example.com,,,,",
        ",Missing,nofirst@example.com,,,,",
      ].join("\n");

      const res = await POST(buildCsvRequest(csv));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.created).toBe(2);
      expect(json.data.skipped).toBe(0);
      expect(json.data.errors).toHaveLength(1);
      expect(json.data.errors[0]).toMatch(/^Row 4:/);

      const ann = await prisma.candidate.findUnique({
        where: { email: "ann@example.com" },
        include: { applications: true },
      });
      expect(ann?.githubUrl).toBe("https://github.com/ann");
      expect(ann?.location).toBe("Pune");
      expect(ann?.applications[0].stage).toBe("NEW");

      expect(await prisma.emailLog.count()).toBe(0);
      expect(sendActionEmail).not.toHaveBeenCalled();
    });

    it("skips duplicate applications and sends per row when the toggle is on", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.orgSettings.upsert({
        where: { id: "singleton" },
        create: { id: "singleton", autoSendScreeningOnCreate: true },
        update: { autoSendScreeningOnCreate: true },
      });
      const existing = await prisma.candidate.create({
        data: { firstName: "Dup", lastName: "E", email: "dup@example.com" },
      });
      await prisma.application.create({
        data: { candidateId: existing.id, jobId, stage: "NEW" },
      });

      const { POST } = await import("@/app/api/candidates/import/route");
      const { sendActionEmail } = await import("@/lib/email/actions");

      const csv = [
        "firstName,lastName,email",
        "Dup,E,dup@example.com",
        "New,Person,new@example.com",
      ].join("\n");

      const res = await POST(buildCsvRequest(csv));
      const json = await res.json();
      expect(json.data.created).toBe(1);
      expect(json.data.skipped).toBe(1);
      expect(sendActionEmail).toHaveBeenCalledTimes(1);
      expect(vi.mocked(sendActionEmail).mock.calls[0][1]).toBe("SCREENING");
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
      // P5: Drive links are null when no file ids are stored
      expect(json.data.driveLinks).toEqual({ resume: null, coverLetter: null });
    });

    it("includes driveLinks built from file ids and per-application sync info", async () => {
      const { prisma } = await import("@/lib/prisma");
      const candidate = await prisma.candidate.create({
        data: {
          firstName: "Drive",
          lastName: "User",
          email: "driveuser@example.com",
          resumeUrl: "drive:res-file-1",
          resumeDriveFileId: "res-file-1",
          applications: { create: { jobId, stage: "NEW" } },
        },
      });

      const { GET } = await import("@/app/api/candidates/[id]/route");
      const res = await GET(new NextRequest(`http://localhost/api/candidates/${candidate.id}`), {
        params: Promise.resolve({ id: candidate.id }),
      });
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.driveLinks).toEqual({
        resume: "https://drive.google.com/file/d/res-file-1/view",
        coverLetter: null,
      });
      expect(json.data.applications).toHaveLength(1);
      expect(json.data.applications[0].sync).toEqual({ lastSyncAt: null, snapshotAt: null, masterRowIndex: null });
      expect(json.data.applications[0].syncSnapshot).toBeUndefined();
    });

    it("returns 404 for non-existent candidate", async () => {
      const { GET } = await import("@/app/api/candidates/[id]/route");
      const req = new NextRequest("http://localhost/api/candidates/nonexistent");
      const res = await GET(req, { params: Promise.resolve({ id: "nonexistent" }) });
      expect(res.status).toBe(404);
    });
  });

  describe("DELETE /api/candidates/[id]", () => {
    it("hard-deletes the candidate and reports sheetRowsRetained: 0 when nothing was synced", async () => {
      const { prisma } = await import("@/lib/prisma");
      const candidate = await prisma.candidate.create({
        data: {
          firstName: "Del",
          lastName: "Me",
          email: "delme@example.com",
          applications: { create: { jobId, stage: "NEW" } },
        },
      });

      const { DELETE } = await import("@/app/api/candidates/[id]/route");
      const res = await DELETE(
        new NextRequest(`http://localhost/api/candidates/${candidate.id}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: candidate.id }) }
      );
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data).toEqual({ deleted: true, sheetRowsRetained: 0 });
      expect(await prisma.candidate.findUnique({ where: { id: candidate.id } })).toBeNull();
      expect(await prisma.application.count({ where: { candidateId: candidate.id } })).toBe(0);
    });

    it("counts applications that had a synced master row", async () => {
      const { prisma } = await import("@/lib/prisma");
      const candidate = await prisma.candidate.create({
        data: {
          firstName: "Synced",
          lastName: "Row",
          email: "synced@example.com",
          applications: {
            create: { jobId, stage: "NEW", syncSnapshot: { create: { masterRowIndex: 7 } } },
          },
        },
      });

      const { DELETE } = await import("@/app/api/candidates/[id]/route");
      const res = await DELETE(
        new NextRequest(`http://localhost/api/candidates/${candidate.id}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: candidate.id }) }
      );
      expect(res.status).toBe(200);
      expect((await res.json()).data).toEqual({ deleted: true, sheetRowsRetained: 1 });
    });

    it("returns 404 for an unknown candidate", async () => {
      const { DELETE } = await import("@/app/api/candidates/[id]/route");
      const res = await DELETE(new NextRequest("http://localhost/api/candidates/nope", { method: "DELETE" }), {
        params: Promise.resolve({ id: "nope" }),
      });
      expect(res.status).toBe(404);
    });
  });

  describe("GET /api/candidates", () => {
    it("returns paginated list with Phase 4 fields", async () => {
      const { prisma } = await import("@/lib/prisma");
      const alice = await prisma.candidate.create({
        data: {
          firstName: "Alice",
          lastName: "A",
          email: "alice@test.com",
          priority: "HIGH",
          profile: {
            create: {
              skills: "[]",
              totalExperienceYears: 4,
              experienceEntries: "[]",
              educationEntries: "[]",
              educationLevel: "BACHELOR",
              currentTitle: "Engineer",
              experienceLevel: "MID_LEVEL",
            },
          },
        },
      });
      await prisma.application.create({
        data: { candidateId: alice.id, jobId, stage: "SCREENING_SENT" },
      });
      await prisma.candidate.create({
        data: { firstName: "Bob", lastName: "B", email: "bob@test.com", priority: "LOW" },
      });

      const { GET } = await import("@/app/api/candidates/route");
      const res = await GET(new NextRequest("http://localhost/api/candidates?page=1&pageSize=10"));
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json.data.total).toBe(2);
      expect(json.data.page).toBe(1);
      const a = json.data.candidates.find((c: { email: string }) => c.email === "alice@test.com");
      expect(a.priority).toBe("HIGH");
      expect(a).toHaveProperty("nextFollowUpDate");
      expect(a.profile).toEqual({
        currentTitle: "Engineer",
        totalExperienceYears: 4,
        experienceLevel: "MID_LEVEL",
      });
      expect(a.applications[0]).toMatchObject({
        stage: "SCREENING_SENT",
        jobId,
        hiringDecision: "PENDING",
        job: { title: "Software Engineer" },
      });
    });

    it("accepts ?stage=SCREENING_SENT and filters", async () => {
      const { prisma } = await import("@/lib/prisma");
      const c1 = await prisma.candidate.create({
        data: { firstName: "S", lastName: "One", email: "s1@test.com" },
      });
      await prisma.application.create({
        data: { candidateId: c1.id, jobId, stage: "SCREENING_SENT" },
      });
      const c2 = await prisma.candidate.create({
        data: { firstName: "N", lastName: "Two", email: "n2@test.com" },
      });
      await prisma.application.create({ data: { candidateId: c2.id, jobId, stage: "NEW" } });

      const { GET } = await import("@/app/api/candidates/route");
      const res = await GET(new NextRequest("http://localhost/api/candidates?stage=SCREENING_SENT"));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.total).toBe(1);
      expect(json.data.candidates[0].email).toBe("s1@test.com");
    });

    it("rejects the legacy ?stage=APPLIED with 422", async () => {
      const { GET } = await import("@/app/api/candidates/route");
      const res = await GET(new NextRequest("http://localhost/api/candidates?stage=APPLIED"));
      expect(res.status).toBe(422);
      const json = await res.json();
      expect(json.error.code).toBe("VALIDATION_ERROR");
    });

    it("filters by ?priority=HIGH and rejects invalid priority", async () => {
      const { prisma } = await import("@/lib/prisma");
      await prisma.candidate.createMany({
        data: [
          { firstName: "Hi", lastName: "P", email: "hi@test.com", priority: "HIGH" },
          { firstName: "Lo", lastName: "P", email: "lo@test.com", priority: "LOW" },
          { firstName: "No", lastName: "P", email: "no@test.com" },
        ],
      });

      const { GET } = await import("@/app/api/candidates/route");
      const res = await GET(new NextRequest("http://localhost/api/candidates?priority=HIGH"));
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.data.total).toBe(1);
      expect(json.data.candidates[0].email).toBe("hi@test.com");

      const bad = await GET(new NextRequest("http://localhost/api/candidates?priority=URGENT"));
      expect(bad.status).toBe(422);
    });
  });
});
