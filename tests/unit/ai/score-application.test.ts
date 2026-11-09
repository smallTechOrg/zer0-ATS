import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the LLM client
vi.mock("@/lib/ai/client", () => ({
  llmClient: {
    chat: vi.fn(),
  },
  renderPrompt: vi.fn((template: string, vars: Record<string, string>) =>
    template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "")
  ),
}));

// Mock prisma
vi.mock("@/lib/prisma", () => ({
  prisma: {
    application: {
      findUnique: vi.fn(),
    },
    applicationScore: {
      upsert: vi.fn(),
    },
  },
}));

// Mock fs
vi.mock("fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("fs")>();
  return {
    ...actual,
    readFileSync: vi.fn().mockReturnValue("Score: {{required_skills}} {{candidate_skills}}"),
  };
});

function makeApplication(overrides: Record<string, unknown> = {}) {
  return {
    id: "app-1",
    candidateId: "cand-1",
    job: {
      id: "job-1",
      title: "Software Engineer",
      description: "Build great software",
      scoringCriteria: {
        skillsWeight: 0.3,
        experienceWeight: 0.25,
        educationWeight: 0.2,
        relevanceWeight: 0.25,
        requiredSkills: '["TypeScript","React"]',
        preferredSkills: '["GraphQL"]',
        minExperienceYears: 3,
        minEducationLevel: "BACHELOR",
      },
    },
    candidate: {
      id: "cand-1",
      profile: {
        skills: '["TypeScript","React","Node.js"]',
        programmingLanguages: '["TypeScript"]',
        frameworksTools: '["React","Node.js"]',
        certifications: "[]",
        notableProjects: "[]",
        totalExperienceYears: 5.0,
        relevantExperienceYears: 4,
        experienceLevel: "MID_LEVEL",
        experienceEntries: "[]",
        educationEntries: "[]",
        educationLevel: "BACHELOR",
        currentTitle: "Software Engineer",
        currentEmployer: "TechCo",
        summary: "Experienced developer",
        degree: "Bachelor of Science",
        fieldOfStudy: "Computer Science",
        institution: "State University",
        graduationYear: 2019,
        cgpa: null,
      },
    },
    formResponses: [],
    ...overrides,
  };
}

describe("scoreApplication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("throws ScoringError if application not found", async () => {
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.application.findUnique).mockResolvedValueOnce(null);

    const { scoreApplication, ScoringError } = await import(
      "@/lib/ai/score-application"
    );
    await expect(scoreApplication("nonexistent")).rejects.toThrow(ScoringError);
  });

  it("throws MissingProfileError if candidate has no profile", async () => {
    const { prisma } = await import("@/lib/prisma");
    const app = makeApplication({ candidate: { id: "cand-1", profile: null } });
    vi.mocked(prisma.application.findUnique).mockResolvedValueOnce(app as never);

    const { scoreApplication, MissingProfileError } = await import(
      "@/lib/ai/score-application"
    );
    await expect(scoreApplication("app-1")).rejects.toThrow(MissingProfileError);
  });

  it("computes weighted total and writes ApplicationScore", async () => {
    const { prisma } = await import("@/lib/prisma");
    const { llmClient } = await import("@/lib/ai/client");

    vi.mocked(prisma.application.findUnique).mockResolvedValueOnce(
      makeApplication() as never
    );

    // Mock parallel LLM calls
    vi.mocked(llmClient.chat)
      .mockResolvedValueOnce({
        content: JSON.stringify({
          score: 90,
          matchedRequired: ["TypeScript", "React"],
          matchedPreferred: [],
          reasoning: "Has all required skills",
        }),
        usage: { promptTokens: 100, completionTokens: 50 },
      })
      .mockResolvedValueOnce({
        content: JSON.stringify({
          score: 85,
          reasoning: "Strong background for this role",
        }),
        usage: { promptTokens: 120, completionTokens: 60 },
      });

    vi.mocked(prisma.applicationScore.upsert).mockResolvedValueOnce({} as never);

    const { scoreApplication } = await import("@/lib/ai/score-application");
    await expect(scoreApplication("app-1")).resolves.toBeUndefined();

    const upsertCall = vi.mocked(prisma.applicationScore.upsert).mock.calls[0][0];
    const createData = upsertCall.create;

    // skills: 90 * 0.3 = 27
    // experience: 5.0 >= 3 → 100 * 0.25 = 25
    // education: BACHELOR >= BACHELOR → 100 * 0.2 = 20
    // relevance: 85 * 0.25 = 21.25
    // total = 93.25
    expect(createData.total).toBeCloseTo(93.25, 1);
    expect(createData.skillsScore).toBe(90);
    expect(createData.experienceScore).toBe(100);
    expect(createData.educationScore).toBe(100);
    expect(createData.relevanceScore).toBe(85);
  });

  describe("computeExperienceScore (deterministic)", () => {
    it("returns 100 when actual >= required", async () => {
      const { prisma } = await import("@/lib/prisma");
      const { llmClient } = await import("@/lib/ai/client");

      const app = makeApplication();
      // 5.0 >= 3 → 100
      vi.mocked(prisma.application.findUnique).mockResolvedValueOnce(app as never);
      vi.mocked(llmClient.chat)
        .mockResolvedValueOnce({
          content: JSON.stringify({ score: 50, matchedRequired: [], matchedPreferred: [], reasoning: "ok" }),
          usage: { promptTokens: 10, completionTokens: 10 },
        })
        .mockResolvedValueOnce({
          content: JSON.stringify({ score: 50, reasoning: "ok" }),
          usage: { promptTokens: 10, completionTokens: 10 },
        });
      vi.mocked(prisma.applicationScore.upsert).mockResolvedValueOnce({} as never);

      const { scoreApplication } = await import("@/lib/ai/score-application");
      await scoreApplication("app-1");

      const call = vi.mocked(prisma.applicationScore.upsert).mock.calls[0][0];
      expect(call.create.experienceScore).toBe(100);
    });

    it("returns 75 when actual >= 75% of required", async () => {
      const { prisma } = await import("@/lib/prisma");
      const { llmClient } = await import("@/lib/ai/client");

      // 2.25 years vs required 3 (75% of 3 = 2.25)
      const app = makeApplication();
      app.candidate.profile!.totalExperienceYears = 2.25;
      vi.mocked(prisma.application.findUnique).mockResolvedValueOnce(app as never);
      vi.mocked(llmClient.chat)
        .mockResolvedValueOnce({
          content: JSON.stringify({ score: 50, matchedRequired: [], matchedPreferred: [], reasoning: "ok" }),
          usage: { promptTokens: 10, completionTokens: 10 },
        })
        .mockResolvedValueOnce({
          content: JSON.stringify({ score: 50, reasoning: "ok" }),
          usage: { promptTokens: 10, completionTokens: 10 },
        });
      vi.mocked(prisma.applicationScore.upsert).mockResolvedValueOnce({} as never);

      const { scoreApplication } = await import("@/lib/ai/score-application");
      await scoreApplication("app-1");

      const call = vi.mocked(prisma.applicationScore.upsert).mock.calls[0][0];
      expect(call.create.experienceScore).toBe(75);
    });
  });

  describe("computeEducationScore (deterministic)", () => {
    it("returns 100 when education level meets minimum", async () => {
      const { prisma } = await import("@/lib/prisma");
      const { llmClient } = await import("@/lib/ai/client");

      const app = makeApplication();
      // BACHELOR >= BACHELOR → 100
      vi.mocked(prisma.application.findUnique).mockResolvedValueOnce(app as never);
      vi.mocked(llmClient.chat)
        .mockResolvedValueOnce({
          content: JSON.stringify({ score: 70, matchedRequired: [], matchedPreferred: [], reasoning: "ok" }),
          usage: { promptTokens: 10, completionTokens: 10 },
        })
        .mockResolvedValueOnce({
          content: JSON.stringify({ score: 70, reasoning: "ok" }),
          usage: { promptTokens: 10, completionTokens: 10 },
        });
      vi.mocked(prisma.applicationScore.upsert).mockResolvedValueOnce({} as never);

      const { scoreApplication } = await import("@/lib/ai/score-application");
      await scoreApplication("app-1");

      const call = vi.mocked(prisma.applicationScore.upsert).mock.calls[0][0];
      expect(call.create.educationScore).toBe(100);
    });

    it("returns 60 when education is one level below minimum", async () => {
      const { prisma } = await import("@/lib/prisma");
      const { llmClient } = await import("@/lib/ai/client");

      const app = makeApplication();
      app.candidate.profile!.educationLevel = "ASSOCIATE"; // one below BACHELOR
      vi.mocked(prisma.application.findUnique).mockResolvedValueOnce(app as never);
      vi.mocked(llmClient.chat)
        .mockResolvedValueOnce({
          content: JSON.stringify({ score: 70, matchedRequired: [], matchedPreferred: [], reasoning: "ok" }),
          usage: { promptTokens: 10, completionTokens: 10 },
        })
        .mockResolvedValueOnce({
          content: JSON.stringify({ score: 70, reasoning: "ok" }),
          usage: { promptTokens: 10, completionTokens: 10 },
        });
      vi.mocked(prisma.applicationScore.upsert).mockResolvedValueOnce({} as never);

      const { scoreApplication } = await import("@/lib/ai/score-application");
      await scoreApplication("app-1");

      const call = vi.mocked(prisma.applicationScore.upsert).mock.calls[0][0];
      expect(call.create.educationScore).toBe(60);
    });

    it("returns 20 when education is two or more levels below minimum", async () => {
      const { prisma } = await import("@/lib/prisma");
      const { llmClient } = await import("@/lib/ai/client");

      const app = makeApplication();
      app.candidate.profile!.educationLevel = "NONE"; // 2+ below BACHELOR
      vi.mocked(prisma.application.findUnique).mockResolvedValueOnce(app as never);
      vi.mocked(llmClient.chat)
        .mockResolvedValueOnce({
          content: JSON.stringify({ score: 70, matchedRequired: [], matchedPreferred: [], reasoning: "ok" }),
          usage: { promptTokens: 10, completionTokens: 10 },
        })
        .mockResolvedValueOnce({
          content: JSON.stringify({ score: 70, reasoning: "ok" }),
          usage: { promptTokens: 10, completionTokens: 10 },
        });
      vi.mocked(prisma.applicationScore.upsert).mockResolvedValueOnce({} as never);

      const { scoreApplication } = await import("@/lib/ai/score-application");
      await scoreApplication("app-1");

      const call = vi.mocked(prisma.applicationScore.upsert).mock.calls[0][0];
      expect(call.create.educationScore).toBe(20);
    });
  });
});
