import fs from "fs";
import path from "path";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { llmClient, renderPrompt } from "@/lib/ai/client";
import { logger } from "@/lib/logger";
import type { ExperienceEntry, EducationEntry, FormAnswer } from "@/types/prisma-json";

const SKILLS_PROMPT_PATH = path.join(process.cwd(), "src/prompts/score-skills.txt");
const RELEVANCE_PROMPT_PATH = path.join(process.cwd(), "src/prompts/score-relevance.txt");

const EDUCATION_RANK: Record<string, number> = {
  NONE: 0,
  ASSOCIATE: 1,
  BACHELOR: 2,
  MASTER: 3,
  PHD: 4,
};

// ─── Errors ───────────────────────────────────────────────────────────────────

export class MissingProfileError extends Error {
  constructor(candidateId: string) {
    super(`Candidate ${candidateId} has no parsed profile`);
    this.name = "MissingProfileError";
  }
}

export class ScoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScoringError";
  }
}

// ─── LLM output schemas ───────────────────────────────────────────────────────

const SkillsScoreSchema = z.object({
  score: z.number().min(0).max(100),
  matchedRequired: z.array(z.string()),
  matchedPreferred: z.array(z.string()),
  reasoning: z.string(),
});

const RelevanceScoreSchema = z.object({
  score: z.number().min(0).max(100),
  reasoning: z.string(),
});

// ─── Deterministic score helpers ─────────────────────────────────────────────

function computeExperienceScore(
  actualYears: number,
  minYears: number | null
): number {
  if (minYears === null) return 100;
  if (actualYears >= minYears) return 100;
  if (actualYears >= minYears * 0.75) return 75;
  if (actualYears >= minYears * 0.5) return 50;
  return 25;
}

function computeEducationScore(actualLevel: string, minLevel: string): number {
  const actualRank = EDUCATION_RANK[actualLevel] ?? 0;
  const minRank = EDUCATION_RANK[minLevel] ?? 0;
  if (actualRank >= minRank) return 100;
  if (actualRank === minRank - 1) return 60;
  return 20;
}

// ─── Main export ─────────────────────────────────────────────────────────────

/**
 * Score a candidate's application using AI + deterministic computation.
 * Reads CandidateProfile + ScoringCriteria, runs 2 parallel LLM calls,
 * and writes ApplicationScore.
 */
export async function scoreApplication(
  applicationId: string,
  includeFormAnswers = false
): Promise<void> {
  const start = Date.now();

  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: {
      job: { include: { scoringCriteria: true } },
      candidate: { include: { profile: true } },
      formResponses: true,
    },
  });

  if (!application) {
    throw new ScoringError(`Application ${applicationId} not found`);
  }

  const profile = application.candidate.profile;
  if (!profile) {
    throw new MissingProfileError(application.candidateId);
  }

  const criteria = application.job.scoringCriteria;

  // Weights — use defaults if no criteria
  const skillsWeight = criteria?.skillsWeight ?? 0.3;
  const experienceWeight = criteria?.experienceWeight ?? 0.25;
  const educationWeight = criteria?.educationWeight ?? 0.2;
  const relevanceWeight = criteria?.relevanceWeight ?? 0.25;
  const minExperienceYears = criteria?.minExperienceYears ?? null;
  const minEducationLevel = criteria?.minEducationLevel ?? "NONE";
  const requiredSkills: string[] = criteria
    ? (JSON.parse(criteria.requiredSkills) as string[])
    : [];
  const preferredSkills: string[] = criteria
    ? (JSON.parse(criteria.preferredSkills) as string[])
    : [];

  // Step 3: Deterministic scores
  const experienceScore = computeExperienceScore(
    profile.totalExperienceYears,
    minExperienceYears
  );
  const educationScore = computeEducationScore(
    profile.educationLevel,
    minEducationLevel
  );

  const experienceReasoning = `Experience score: ${experienceScore}/100 based on ${profile.totalExperienceYears} years of experience${minExperienceYears != null ? ` (minimum required: ${minExperienceYears} years)` : " (no minimum set)"}`;
  const educationReasoning = `Education score: ${educationScore}/100 based on ${profile.educationLevel} level${minEducationLevel !== "NONE" ? ` (minimum required: ${minEducationLevel})` : " (no minimum set)"}`;

  // Step 4: Build LLM inputs
  const candidateSkills = JSON.parse(profile.skills) as string[];
  const experienceEntries = JSON.parse(profile.experienceEntries) as ExperienceEntry[];
  const educationEntries = JSON.parse(profile.educationEntries) as EducationEntry[];

  let formAnswersSection = "";
  if (includeFormAnswers && application.formResponses.length > 0) {
    const allAnswers: FormAnswer[] = application.formResponses.flatMap((fr) =>
      JSON.parse(fr.answers) as FormAnswer[]
    );
    if (allAnswers.length > 0) {
      formAnswersSection = `\nScreening form answers (incorporate into your assessment):\n${allAnswers
        .map((a) => `Q (${a.questionId}): ${a.answer}`)
        .join("\n")}`;
    }
  }

  const skillsPromptTemplate = fs.readFileSync(SKILLS_PROMPT_PATH, "utf-8");
  const relevancePromptTemplate = fs.readFileSync(RELEVANCE_PROMPT_PATH, "utf-8");

  const skillsPrompt = renderPrompt(skillsPromptTemplate, {
    required_skills: requiredSkills.join(", ") || "None specified",
    preferred_skills: preferredSkills.join(", ") || "None specified",
    candidate_skills: candidateSkills.join(", ") || "None listed",
    form_answers_section: formAnswersSection,
  });

  const relevancePrompt = renderPrompt(relevancePromptTemplate, {
    job_title: application.job.title,
    job_description: application.job.description ?? "No description provided",
    candidate_summary: profile.summary ?? "No summary available",
    candidate_skills: candidateSkills.join(", ") || "None listed",
    candidate_experience_json: JSON.stringify(experienceEntries, null, 2),
    candidate_education_json: JSON.stringify(educationEntries, null, 2),
    form_answers_section: formAnswersSection,
  });

  // Step 5: Parallel LLM calls
  let skillsScore: z.infer<typeof SkillsScoreSchema>;
  let relevanceScore: z.infer<typeof RelevanceScoreSchema>;

  try {
    const [skillsResponse, relevanceResponse] = await Promise.all([
      llmClient.chat(skillsPrompt, { temperature: 0, responseFormat: "json_object" }),
      llmClient.chat(relevancePrompt, { temperature: 0, responseFormat: "json_object" }),
    ]);

    const skillsParsed = SkillsScoreSchema.safeParse(
      JSON.parse(skillsResponse.content)
    );
    const relevanceParsed = RelevanceScoreSchema.safeParse(
      JSON.parse(relevanceResponse.content)
    );

    if (!skillsParsed.success) {
      throw new ScoringError(
        `Skills score validation failed: ${skillsParsed.error.message}`
      );
    }
    if (!relevanceParsed.success) {
      throw new ScoringError(
        `Relevance score validation failed: ${relevanceParsed.error.message}`
      );
    }

    skillsScore = skillsParsed.data;
    relevanceScore = relevanceParsed.data;
  } catch (error) {
    if (error instanceof ScoringError) throw error;
    const msg = error instanceof Error ? error.message : String(error);
    logger.error(
      { operation: "ai.score", applicationId, errorMessage: msg },
      "AI scoring failed"
    );
    throw new ScoringError(msg);
  }

  // Step 7: Weighted total, clamped to [0, 100]
  const total = Math.min(
    100,
    Math.max(
      0,
      skillsScore.score * skillsWeight +
        experienceScore * experienceWeight +
        educationScore * educationWeight +
        relevanceScore.score * relevanceWeight
    )
  );

  // Step 8: Upsert ApplicationScore
  await prisma.applicationScore.upsert({
    where: { applicationId },
    update: {
      total,
      skillsScore: skillsScore.score,
      experienceScore,
      educationScore,
      relevanceScore: relevanceScore.score,
      skillsReasoning: skillsScore.reasoning,
      experienceReasoning,
      educationReasoning,
      relevanceReasoning: relevanceScore.reasoning,
      includedFormAnswers: includeFormAnswers,
      scoredAt: new Date(),
    },
    create: {
      applicationId,
      total,
      skillsScore: skillsScore.score,
      experienceScore,
      educationScore,
      relevanceScore: relevanceScore.score,
      skillsReasoning: skillsScore.reasoning,
      experienceReasoning,
      educationReasoning,
      relevanceReasoning: relevanceScore.reasoning,
      includedFormAnswers: includeFormAnswers,
    },
  });

  logger.info(
    {
      operation: "ai.score",
      applicationId,
      durationMs: Date.now() - start,
      total,
      skillsScore: skillsScore.score,
      experienceScore,
      educationScore,
      relevanceScore: relevanceScore.score,
    },
    "Application scored"
  );
}
