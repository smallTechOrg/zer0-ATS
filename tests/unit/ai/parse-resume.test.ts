import { describe, it, expect, vi, beforeEach } from "vitest";
import type { LlmClient } from "@/lib/ai/client";

// Mock the LLM client module
vi.mock("@/lib/ai/client", () => ({
  llmClient: {
    chat: vi.fn(),
  } as LlmClient,
  renderPrompt: vi.fn((template: string, vars: Record<string, string>) => {
    return template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
  }),
}));

// Mock prisma
vi.mock("@/lib/prisma", () => ({
  prisma: {
    candidate: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    candidateProfile: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
  },
}));

// Mock fs to avoid reading actual prompt file
vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs")>();
  return {
    ...actual,
    readFileSync: vi
      .fn()
      .mockReturnValue("You are a resume parser. The candidate is being considered for the role: {{job_title}} {{resume_text}}"),
  };
});

/** A complete Phase 4 LLM output with every field populated. */
function fullParsedResume() {
  return {
    firstName: "John",
    lastName: "Doe",
    email: "john@example.com",
    phone: "+91 98765 43210",
    linkedinUrl: "https://linkedin.com/in/johndoe",
    githubUrl: "https://github.com/johndoe",
    location: "Bengaluru, India",
    currentTitle: "ML Engineer",
    currentEmployer: "TechCorp",
    summary:
      "Experienced machine learning engineer with expertise in Python and PyTorch. Strong background in applied research and production ML systems.",
    skills: ["Python", "PyTorch", "Docker", "TypeScript"],
    programmingLanguages: ["Python", "TypeScript"],
    frameworksTools: ["PyTorch", "Docker"],
    certifications: ["AWS Solutions Architect"],
    notableProjects: [
      { name: "Sentiment Pipeline", description: "Streaming NLP pipeline.", url: "https://example.com/p" },
    ],
    totalExperienceYears: 5,
    relevantExperienceYears: 3.5,
    experienceLevel: "MID_LEVEL",
    experienceEntries: [
      {
        company: "TechCorp",
        title: "ML Engineer",
        startDate: "2019-01",
        endDate: null,
        description: "Built ML systems",
      },
    ],
    educationEntries: [
      { institution: "IIT Bombay", degree: "B.Tech", field: "Computer Science", graduationYear: 2018 },
    ],
    educationLevel: "BACHELOR",
    degree: "B.Tech",
    fieldOfStudy: "Computer Science",
    institution: "IIT Bombay",
    graduationYear: 2018,
    cgpa: "8.4 CGPA",
  };
}

function candidateRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "cand-1",
    firstName: "John",
    lastName: "Doe",
    email: "john@example.com",
    phone: null,
    linkedinUrl: null,
    githubUrl: null,
    location: null,
    rawResumeText: "John Doe - ML Engineer with 5 years of experience",
    applications: [{ job: { title: "AI Engineer" } }],
    ...overrides,
  };
}

describe("ParsedResumeSchema", () => {
  it("validates a full LLM JSON with all Phase 4 fields", async () => {
    const { ParsedResumeSchema } = await import("@/lib/ai/parse-resume");
    const result = ParsedResumeSchema.safeParse(fullParsedResume());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.githubUrl).toBe("https://github.com/johndoe");
      expect(result.data.notableProjects[0].name).toBe("Sentiment Pipeline");
      expect(result.data.relevantExperienceYears).toBe(3.5);
      expect(result.data.experienceLevel).toBe("MID_LEVEL");
      expect(result.data.cgpa).toBe("8.4 CGPA");
    }
  });

  it("tolerates missing optional nullable fields (defaults them to null)", async () => {
    const { ParsedResumeSchema } = await import("@/lib/ai/parse-resume");
    const partial: Record<string, unknown> = fullParsedResume();
    delete partial.relevantExperienceYears;
    delete partial.experienceLevel;
    delete partial.graduationYear;
    delete partial.cgpa;
    delete partial.githubUrl;
    delete partial.email;
    delete partial.currentEmployer;

    const result = ParsedResumeSchema.safeParse(partial);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.relevantExperienceYears).toBeNull();
      expect(result.data.experienceLevel).toBeNull();
      expect(result.data.graduationYear).toBeNull();
      expect(result.data.cgpa).toBeNull();
      expect(result.data.githubUrl).toBeNull();
      expect(result.data.email).toBeNull();
      expect(result.data.currentEmployer).toBeNull();
    }
  });

  it("coerces out-of-range nullable values to null and malformed email to null", async () => {
    const { ParsedResumeSchema } = await import("@/lib/ai/parse-resume");
    const result = ParsedResumeSchema.safeParse({
      ...fullParsedResume(),
      graduationYear: 0,
      experienceLevel: "GURU",
      email: "not-an-email",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.graduationYear).toBeNull();
      expect(result.data.experienceLevel).toBeNull();
      expect(result.data.email).toBeNull();
    }
  });

  it("still rejects when a non-nullable field is missing", async () => {
    const { ParsedResumeSchema } = await import("@/lib/ai/parse-resume");
    const partial: Record<string, unknown> = fullParsedResume();
    delete partial.programmingLanguages;
    expect(ParsedResumeSchema.safeParse(partial).success).toBe(false);

    const noSummary: Record<string, unknown> = fullParsedResume();
    delete noSummary.summary;
    expect(ParsedResumeSchema.safeParse(noSummary).success).toBe(false);
  });
});

describe("mergeParsedProfile", () => {
  it("writes every lockable field when nothing is locked", async () => {
    const { mergeParsedProfile, ParsedResumeSchema, PROFILE_LOCKABLE_FIELDS } = await import(
      "@/lib/ai/parse-resume"
    );
    const parsed = ParsedResumeSchema.parse(fullParsedResume());
    const merged = mergeParsedProfile(parsed, []);

    expect(Object.keys(merged).sort()).toEqual([...PROFILE_LOCKABLE_FIELDS].sort());
    expect(merged.skills).toBe(JSON.stringify(["Python", "PyTorch", "Docker", "TypeScript"]));
    expect(merged.programmingLanguages).toBe(JSON.stringify(["Python", "TypeScript"]));
    expect(merged.notableProjects).toBe(JSON.stringify(fullParsedResume().notableProjects));
    expect(merged.institution).toBe("IIT Bombay");
    expect(merged.graduationYear).toBe(2018);
    // Person fields are never part of the profile write
    expect(merged).not.toHaveProperty("firstName");
    expect(merged).not.toHaveProperty("email");
    expect(merged).not.toHaveProperty("githubUrl");
  });

  it("leaves locked fields out entirely", async () => {
    const { mergeParsedProfile, ParsedResumeSchema } = await import("@/lib/ai/parse-resume");
    const parsed = ParsedResumeSchema.parse(fullParsedResume());
    const merged = mergeParsedProfile(parsed, ["institution", "skills", "cgpa"]);

    expect(merged).not.toHaveProperty("institution");
    expect(merged).not.toHaveProperty("skills");
    expect(merged).not.toHaveProperty("cgpa");
    expect(merged.degree).toBe("B.Tech");
    expect(merged.summary).toContain("machine learning");
  });

  it("ignores unknown names in the locked list", async () => {
    const { mergeParsedProfile, ParsedResumeSchema, PROFILE_LOCKABLE_FIELDS } = await import(
      "@/lib/ai/parse-resume"
    );
    const parsed = ParsedResumeSchema.parse(fullParsedResume());
    const merged = mergeParsedProfile(parsed, ["firstName", "nonsense"]);
    expect(Object.keys(merged)).toHaveLength(PROFILE_LOCKABLE_FIELDS.length);
  });
});

describe("parseResume", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("throws AiParseError if candidate has no rawResumeText", async () => {
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce(
      candidateRow({ rawResumeText: null }) as never
    );

    const { parseResume, AiParseError } = await import("@/lib/ai/parse-resume");
    await expect(parseResume("cand-1")).rejects.toThrow(AiParseError);
  });

  it("throws AiParseError if candidate not found", async () => {
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce(null);

    const { parseResume, AiParseError } = await import("@/lib/ai/parse-resume");
    await expect(parseResume("nonexistent")).rejects.toThrow(AiParseError);
  });

  it("writes CandidateProfile (all Phase 4 fields) and fills empty person fields", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { llmClient } = await import("@/lib/ai/client");

    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce(
      candidateRow({ phone: "+1 555", applications: [] }) as never
    );
    vi.mocked(prisma.candidateProfile.findUnique).mockResolvedValueOnce(null);
    vi.mocked(llmClient.chat).mockResolvedValueOnce({
      content: JSON.stringify(fullParsedResume()),
      usage: { promptTokens: 100, completionTokens: 200 },
    });
    vi.mocked(prisma.candidateProfile.upsert).mockResolvedValueOnce({} as never);
    vi.mocked(prisma.candidate.update).mockResolvedValueOnce({} as never);

    const { parseResume } = await import("@/lib/ai/parse-resume");
    await expect(parseResume("cand-1")).resolves.toBeUndefined();

    // Prompt: no application and no opts → "unspecified"; maxTokens 3000
    const [prompt, options] = vi.mocked(llmClient.chat).mock.calls[0];
    expect(prompt).toContain("The candidate is being considered for the role: unspecified");
    expect(options?.maxTokens).toBe(3000);

    expect(prisma.candidateProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { candidateId: "cand-1" },
        update: expect.objectContaining({
          skills: JSON.stringify(["Python", "PyTorch", "Docker", "TypeScript"]),
          programmingLanguages: JSON.stringify(["Python", "TypeScript"]),
          frameworksTools: JSON.stringify(["PyTorch", "Docker"]),
          certifications: JSON.stringify(["AWS Solutions Architect"]),
          totalExperienceYears: 5,
          relevantExperienceYears: 3.5,
          experienceLevel: "MID_LEVEL",
          educationLevel: "BACHELOR",
          currentTitle: "ML Engineer",
          currentEmployer: "TechCorp",
          degree: "B.Tech",
          institution: "IIT Bombay",
          graduationYear: 2018,
          cgpa: "8.4 CGPA",
        }),
        create: expect.objectContaining({ candidateId: "cand-1", adminEditedFields: "[]" }),
      })
    );

    // Person fields: phone already set → untouched; others empty → filled
    expect(prisma.candidate.update).toHaveBeenCalledWith({
      where: { id: "cand-1" },
      data: {
        linkedinUrl: "https://linkedin.com/in/johndoe",
        githubUrl: "https://github.com/johndoe",
        location: "Bengaluru, India",
      },
    });
  });

  it("uses the most recent application's job title, or opts.jobTitle when given", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { llmClient } = await import("@/lib/ai/client");
    const { parseResume } = await import("@/lib/ai/parse-resume");

    vi.mocked(prisma.candidate.findUnique).mockResolvedValue(candidateRow() as never);
    vi.mocked(prisma.candidateProfile.findUnique).mockResolvedValue(null);
    vi.mocked(llmClient.chat).mockResolvedValue({
      content: JSON.stringify(fullParsedResume()),
      usage: { promptTokens: 1, completionTokens: 1 },
    });
    vi.mocked(prisma.candidateProfile.upsert).mockResolvedValue({} as never);
    vi.mocked(prisma.candidate.update).mockResolvedValue({} as never);

    await parseResume("cand-1");
    expect(vi.mocked(llmClient.chat).mock.calls[0][0]).toContain("The candidate is being considered for the role: AI Engineer");

    await parseResume("cand-1", { jobTitle: "Data Scientist" });
    expect(vi.mocked(llmClient.chat).mock.calls[1][0]).toContain("The candidate is being considered for the role: Data Scientist");
  });

  it("leaves institution unchanged when it is in adminEditedFields", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { llmClient } = await import("@/lib/ai/client");

    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce(candidateRow() as never);
    vi.mocked(prisma.candidateProfile.findUnique).mockResolvedValueOnce({
      candidateId: "cand-1",
      institution: "Admin University",
      adminEditedFields: JSON.stringify(["institution"]),
    } as never);
    vi.mocked(llmClient.chat).mockResolvedValueOnce({
      content: JSON.stringify(fullParsedResume()),
      usage: { promptTokens: 1, completionTokens: 1 },
    });
    vi.mocked(prisma.candidateProfile.upsert).mockResolvedValueOnce({} as never);
    vi.mocked(prisma.candidate.update).mockResolvedValueOnce({} as never);

    const { parseResume } = await import("@/lib/ai/parse-resume");
    await parseResume("cand-1");

    const call = vi.mocked(prisma.candidateProfile.upsert).mock.calls[0][0];
    expect(call.update).not.toHaveProperty("institution");
    expect(call.update).not.toHaveProperty("adminEditedFields");
    expect(call.update).toHaveProperty("degree", "B.Tech");
  });

  it("overwrites institution and clears adminEditedFields with force: true", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { llmClient } = await import("@/lib/ai/client");

    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce(candidateRow() as never);
    vi.mocked(prisma.candidateProfile.findUnique).mockResolvedValueOnce({
      candidateId: "cand-1",
      institution: "Admin University",
      adminEditedFields: JSON.stringify(["institution"]),
    } as never);
    vi.mocked(llmClient.chat).mockResolvedValueOnce({
      content: JSON.stringify(fullParsedResume()),
      usage: { promptTokens: 1, completionTokens: 1 },
    });
    vi.mocked(prisma.candidateProfile.upsert).mockResolvedValueOnce({} as never);
    vi.mocked(prisma.candidate.update).mockResolvedValueOnce({} as never);

    const { parseResume } = await import("@/lib/ai/parse-resume");
    await parseResume("cand-1", { force: true });

    const call = vi.mocked(prisma.candidateProfile.upsert).mock.calls[0][0];
    expect(call.update).toHaveProperty("institution", "IIT Bombay");
    expect(call.update).toHaveProperty("adminEditedFields", "[]");
  });

  it("throws ParseValidationError if LLM returns invalid JSON", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { llmClient } = await import("@/lib/ai/client");

    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce(candidateRow() as never);
    vi.mocked(llmClient.chat).mockResolvedValueOnce({
      content: "not valid json",
      usage: { promptTokens: 50, completionTokens: 10 },
    });

    const { parseResume, ParseValidationError } = await import("@/lib/ai/parse-resume");
    await expect(parseResume("cand-1")).rejects.toThrow(ParseValidationError);
    expect(prisma.candidateProfile.upsert).not.toHaveBeenCalled();
  });

  it("throws ParseValidationError if LLM returns JSON that fails schema validation", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { llmClient } = await import("@/lib/ai/client");

    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce(candidateRow() as never);
    vi.mocked(llmClient.chat).mockResolvedValueOnce({
      content: JSON.stringify({ firstName: "John" }), // missing many required fields
      usage: { promptTokens: 50, completionTokens: 10 },
    });

    const { parseResume, ParseValidationError } = await import("@/lib/ai/parse-resume");
    await expect(parseResume("cand-1")).rejects.toThrow(ParseValidationError);
    expect(prisma.candidateProfile.upsert).not.toHaveBeenCalled();
  });
});
