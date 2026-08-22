import fs from "fs";
import path from "path";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { llmClient, renderPrompt } from "@/lib/ai/client";
import { logger } from "@/lib/logger";

const PROMPT_PATH = path.join(process.cwd(), "src/prompts/parse-resume.txt");

// ─── Zod Schema for LLM output ────────────────────────────────────────────────

const ExperienceEntrySchema = z.object({
  company: z.string(),
  title: z.string(),
  startDate: z.string(),
  endDate: z.string().nullable(),
  description: z.string().nullable(),
});

const EducationEntrySchema = z.object({
  institution: z.string(),
  degree: z.string().nullable(),
  field: z.string().nullable(),
  graduationYear: z.number().nullable(),
});

export const ParsedResumeSchema = z.object({
  firstName: z.string(),
  lastName: z.string(),
  email: z.string().email(),
  phone: z.string().nullable(),
  linkedinUrl: z.string().nullable(),
  location: z.string().nullable(),
  currentTitle: z.string().nullable(),
  summary: z.string().min(10),
  skills: z.array(z.string()).max(50),
  totalExperienceYears: z.number().min(0).max(60),
  experienceEntries: z.array(ExperienceEntrySchema),
  educationEntries: z.array(EducationEntrySchema),
  educationLevel: z.enum(["NONE", "ASSOCIATE", "BACHELOR", "MASTER", "PHD"]),
});

export type ParsedResume = z.infer<typeof ParsedResumeSchema>;

// ─── Errors ───────────────────────────────────────────────────────────────────

export class AiParseError extends Error {
  constructor(
    message: string,
    public readonly candidateId: string,
    public readonly provider: string
  ) {
    super(message);
    this.name = "AiParseError";
  }
}

export class ParseValidationError extends Error {
  constructor(message: string, public readonly rawResponse: string) {
    super(message);
    this.name = "ParseValidationError";
  }
}

// ─── Main export ─────────────────────────────────────────────────────────────

/**
 * Parse a candidate's resume using AI.
 * Reads rawResumeText from DB, calls LLM, writes/replaces CandidateProfile.
 */
export async function parseResume(candidateId: string): Promise<void> {
  const start = Date.now();

  const candidate = await prisma.candidate.findUnique({
    where: { id: candidateId },
  });

  if (!candidate?.rawResumeText) {
    throw new AiParseError(
      "Candidate has no rawResumeText to parse",
      candidateId,
      "none"
    );
  }

  const promptTemplate = fs.readFileSync(PROMPT_PATH, "utf-8");
  const prompt = renderPrompt(promptTemplate, {
    resume_text: candidate.rawResumeText,
  });

  let result: { content: string; usage: { promptTokens: number; completionTokens: number } };
  const provider = "openai";

  try {
    result = await llmClient.chat(prompt, {
      temperature: 0,
      maxTokens: 2000,
      responseFormat: "json_object",
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.error(
      { operation: "ai.parse", candidateId, errorMessage: msg },
      "AI resume parse failed"
    );
    throw new AiParseError(msg, candidateId, provider);
  }

  logger.info(
    {
      operation: "ai.parse",
      provider,
      candidateId,
      durationMs: Date.now() - start,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
    },
    "Resume parsed by AI"
  );

  let parsed: unknown;
  try {
    parsed = JSON.parse(result.content);
  } catch {
    logger.warn(
      { operation: "ai.parse", candidateId, rawResponse: result.content.slice(0, 200) },
      "LLM returned invalid JSON"
    );
    throw new ParseValidationError("LLM returned invalid JSON", result.content);
  }

  const validated = ParsedResumeSchema.safeParse(parsed);
  if (!validated.success) {
    logger.warn(
      {
        operation: "ai.parse",
        candidateId,
        issues: validated.error.issues,
        rawResponse: result.content.slice(0, 200),
      },
      "LLM output failed schema validation"
    );
    throw new ParseValidationError(
      `LLM output failed validation: ${validated.error.message}`,
      result.content
    );
  }

  const profile = validated.data;

  // Upsert CandidateProfile
  await prisma.candidateProfile.upsert({
    where: { candidateId },
    update: {
      skills: JSON.stringify(profile.skills),
      totalExperienceYears: profile.totalExperienceYears,
      experienceEntries: JSON.stringify(profile.experienceEntries),
      educationEntries: JSON.stringify(profile.educationEntries),
      educationLevel: profile.educationLevel,
      currentTitle: profile.currentTitle,
      summary: profile.summary,
      parsedAt: new Date(),
    },
    create: {
      candidateId,
      skills: JSON.stringify(profile.skills),
      totalExperienceYears: profile.totalExperienceYears,
      experienceEntries: JSON.stringify(profile.experienceEntries),
      educationEntries: JSON.stringify(profile.educationEntries),
      educationLevel: profile.educationLevel,
      currentTitle: profile.currentTitle,
      summary: profile.summary,
    },
  });

  // Update Candidate fields only if they were empty on the Candidate row
  const updates: Record<string, string> = {};
  if (!candidate.phone && profile.phone) updates.phone = profile.phone;
  if (!candidate.linkedinUrl && profile.linkedinUrl) updates.linkedinUrl = profile.linkedinUrl;
  if (!candidate.location && profile.location) updates.location = profile.location;

  if (Object.keys(updates).length > 0) {
    await prisma.candidate.update({ where: { id: candidateId }, data: updates });
  }
}
