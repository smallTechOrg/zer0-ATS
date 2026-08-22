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
      upsert: vi.fn(),
    },
  },
}));

// Mock fs to avoid reading actual prompt file
vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs")>();
  return {
    ...actual,
    readFileSync: vi.fn().mockReturnValue("You are a resume parser. {{resume_text}}"),
  };
});

describe("parseResume", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("throws AiParseError if candidate has no rawResumeText", async () => {
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce({
      id: "cand-1",
      rawResumeText: null,
    } as never);

    const { parseResume, AiParseError } = await import("@/lib/ai/parse-resume");
    await expect(parseResume("cand-1")).rejects.toThrow(AiParseError);
  });

  it("throws AiParseError if candidate not found", async () => {
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce(null);

    const { parseResume, AiParseError } = await import("@/lib/ai/parse-resume");
    await expect(parseResume("nonexistent")).rejects.toThrow(AiParseError);
  });

  it("writes CandidateProfile when LLM returns valid output", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { llmClient } = await import("@/lib/ai/client");

    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce({
      id: "cand-1",
      firstName: "John",
      lastName: "Doe",
      email: "john@example.com",
      phone: null,
      linkedinUrl: null,
      location: null,
      rawResumeText: "John Doe - Software Engineer with 5 years of experience",
    } as never);

    const mockProfile = {
      firstName: "John",
      lastName: "Doe",
      email: "john@example.com",
      phone: null,
      linkedinUrl: null,
      location: "San Francisco, CA",
      currentTitle: "Software Engineer",
      summary: "Experienced software engineer with expertise in TypeScript and React. Strong background in full-stack development.",
      skills: ["TypeScript", "React", "Node.js"],
      totalExperienceYears: 5.0,
      experienceEntries: [
        {
          company: "TechCorp",
          title: "Software Engineer",
          startDate: "2019-01",
          endDate: null,
          description: "Built full-stack apps",
        },
      ],
      educationEntries: [
        {
          institution: "MIT",
          degree: "Bachelor of Science",
          field: "Computer Science",
          graduationYear: 2018,
        },
      ],
      educationLevel: "BACHELOR",
    };

    vi.mocked(llmClient.chat).mockResolvedValueOnce({
      content: JSON.stringify(mockProfile),
      usage: { promptTokens: 100, completionTokens: 200 },
    });

    vi.mocked(prisma.candidateProfile.upsert).mockResolvedValueOnce({} as never);
    vi.mocked(prisma.candidate.update).mockResolvedValueOnce({} as never);

    const { parseResume } = await import("@/lib/ai/parse-resume");
    await expect(parseResume("cand-1")).resolves.toBeUndefined();

    expect(prisma.candidateProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { candidateId: "cand-1" },
        update: expect.objectContaining({
          skills: JSON.stringify(["TypeScript", "React", "Node.js"]),
          totalExperienceYears: 5.0,
          educationLevel: "BACHELOR",
          currentTitle: "Software Engineer",
        }),
      })
    );
  });

  it("throws ParseValidationError if LLM returns invalid JSON", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { llmClient } = await import("@/lib/ai/client");

    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce({
      id: "cand-1",
      rawResumeText: "Some resume text",
    } as never);

    vi.mocked(llmClient.chat).mockResolvedValueOnce({
      content: "not valid json",
      usage: { promptTokens: 50, completionTokens: 10 },
    });

    const { parseResume, ParseValidationError } = await import("@/lib/ai/parse-resume");
    await expect(parseResume("cand-1")).rejects.toThrow(ParseValidationError);
  });

  it("throws ParseValidationError if LLM returns JSON that fails schema validation", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { llmClient } = await import("@/lib/ai/client");

    vi.mocked(prisma.candidate.findUnique).mockResolvedValueOnce({
      id: "cand-1",
      rawResumeText: "Some resume text",
    } as never);

    // Missing required fields
    vi.mocked(llmClient.chat).mockResolvedValueOnce({
      content: JSON.stringify({ firstName: "John" }), // missing many required fields
      usage: { promptTokens: 50, completionTokens: 10 },
    });

    const { parseResume, ParseValidationError } = await import("@/lib/ai/parse-resume");
    await expect(parseResume("cand-1")).rejects.toThrow(ParseValidationError);
  });
});
