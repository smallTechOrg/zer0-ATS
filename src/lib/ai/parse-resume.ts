import fs from "fs";
import path from "path";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { llmClient, renderPrompt } from "@/lib/ai/client";
import { logger } from "@/lib/logger";
import {
  EDUCATION_LEVELS,
  EXPERIENCE_LEVELS,
  type EducationEntry,
  type ExperienceEntry,
  type NotableProject,
} from "@/types/prisma-json";

const PROMPT_PATH = path.join(process.cwd(), "src/prompts/parse-resume.txt");

// ─── Zod Schema for LLM output (spec/agent.md → ParsedResumeSchema) ──────────
//
// Leniency policy: a key the spec declares `nullable` is wrapped with
// `.nullable().catch(null)` so that an LLM omitting the key (or emitting an
// out-of-range value such as graduationYear 0 or a malformed email) degrades to
// `null` for that field instead of failing the whole parse. Fields the spec
// declares non-nullable (names, summary, arrays, totalExperienceYears,
// educationLevel) remain strict — their absence is a real validation failure.

/** Nullable string: missing key / non-string → null. */
const lenientString = () => z.string().nullable().catch(null);

const ExperienceEntrySchema = z.object({
  company: z.string(),
  title: z.string(),
  startDate: z.string(),
  endDate: lenientString(),
  description: lenientString(),
});

const EducationEntrySchema = z.object({
  institution: z.string(),
  degree: lenientString(),
  field: lenientString(),
  graduationYear: z.number().nullable().catch(null),
});

const NotableProjectSchema = z.object({
  name: z.string().min(1),
  description: lenientString(),
  url: lenientString(),
});

export const ParsedResumeSchema = z.object({
  firstName: z.string(),
  lastName: z.string(),
  // nullable: malformed or missing email → null (never written anyway).
  email: z.string().email().nullable().catch(null),
  phone: lenientString(),
  linkedinUrl: lenientString(),
  githubUrl: lenientString(),
  location: lenientString(),
  currentTitle: lenientString(),
  currentEmployer: lenientString(),
  summary: z.string().min(10),
  skills: z.array(z.string()).max(50),
  programmingLanguages: z.array(z.string()).max(30),
  frameworksTools: z.array(z.string()).max(50),
  certifications: z.array(z.string()).max(30),
  notableProjects: z.array(NotableProjectSchema).max(15),
  totalExperienceYears: z.number().min(0).max(60),
  // nullable: missing / out-of-range → null.
  relevantExperienceYears: z.number().min(0).max(60).nullable().catch(null),
  // nullable: missing / unknown label → null.
  experienceLevel: z.enum(EXPERIENCE_LEVELS).nullable().catch(null),
  experienceEntries: z.array(ExperienceEntrySchema),
  educationEntries: z.array(EducationEntrySchema),
  educationLevel: z.enum(EDUCATION_LEVELS),
  degree: lenientString(),
  fieldOfStudy: lenientString(),
  institution: lenientString(),
  // nullable: missing / out-of-range (e.g. 0) → null.
  graduationYear: z.number().int().min(1950).max(2100).nullable().catch(null),
  cgpa: lenientString(),
});

export type ParsedResume = z.infer<typeof ParsedResumeSchema>;

// ─── Profile write shape + lockable fields ────────────────────────────────────

/**
 * The CandidateProfile columns parseResume may write (JSON columns as strings,
 * exactly as Prisma stores them). Person fields (name/email/phone/urls/location)
 * live on Candidate and are excluded.
 */
export interface CandidateProfileWrite {
  skills: string;
  programmingLanguages: string;
  frameworksTools: string;
  certifications: string;
  notableProjects: string;
  totalExperienceYears: number;
  relevantExperienceYears: number | null;
  experienceLevel: string | null;
  experienceEntries: string;
  educationEntries: string;
  educationLevel: string;
  currentTitle: string | null;
  currentEmployer: string | null;
  summary: string | null;
  degree: string | null;
  fieldOfStudy: string | null;
  institution: string | null;
  graduationYear: number | null;
  cgpa: string | null;
}

/** Profile keys eligible for the `adminEditedFields` lock (spec/agent.md). */
export const PROFILE_LOCKABLE_FIELDS = [
  "currentTitle",
  "currentEmployer",
  "summary",
  "skills",
  "programmingLanguages",
  "frameworksTools",
  "certifications",
  "notableProjects",
  "totalExperienceYears",
  "relevantExperienceYears",
  "experienceLevel",
  "experienceEntries",
  "educationEntries",
  "educationLevel",
  "degree",
  "fieldOfStudy",
  "institution",
  "graduationYear",
  "cgpa",
] as const satisfies readonly (keyof CandidateProfileWrite)[];

export type ProfileLockableField = (typeof PROFILE_LOCKABLE_FIELDS)[number];

/**
 * Pure merge step: converts a validated ParsedResume into the profile columns
 * to write, omitting every key listed in `locked` (admin-edited fields).
 */
export function mergeParsedProfile(
  parsed: ParsedResume,
  locked: string[]
): Partial<CandidateProfileWrite> {
  const full: CandidateProfileWrite = {
    skills: JSON.stringify(parsed.skills),
    programmingLanguages: JSON.stringify(parsed.programmingLanguages),
    frameworksTools: JSON.stringify(parsed.frameworksTools),
    certifications: JSON.stringify(parsed.certifications),
    notableProjects: JSON.stringify(parsed.notableProjects),
    totalExperienceYears: parsed.totalExperienceYears,
    relevantExperienceYears: parsed.relevantExperienceYears,
    experienceLevel: parsed.experienceLevel,
    experienceEntries: JSON.stringify(parsed.experienceEntries),
    educationEntries: JSON.stringify(parsed.educationEntries),
    educationLevel: parsed.educationLevel,
    currentTitle: parsed.currentTitle,
    currentEmployer: parsed.currentEmployer,
    summary: parsed.summary,
    degree: parsed.degree,
    fieldOfStudy: parsed.fieldOfStudy,
    institution: parsed.institution,
    graduationYear: parsed.graduationYear,
    cgpa: parsed.cgpa,
  };

  const lockedSet = new Set(locked);
  const out: Partial<CandidateProfileWrite> = {};
  for (const key of PROFILE_LOCKABLE_FIELDS) {
    if (!lockedSet.has(key)) {
      // Assigning by narrowed key; the value type matches the key's slot.
      (out as Record<string, unknown>)[key] = full[key];
    }
  }
  return out;
}

function parseLockedFields(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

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

export interface ParseResumeOptions {
  /** Role context for relevantExperienceYears; defaults to the most recent application's job title. */
  jobTitle?: string;
  /** When true, ignore (and clear) adminEditedFields — every profile field is overwritten. */
  force?: boolean;
}

/**
 * Parse a candidate's resume using AI and MERGE the result into CandidateProfile:
 * - profile fields listed in `adminEditedFields` are left untouched (unless `force`)
 * - Candidate person fields (phone, linkedinUrl, githubUrl, location) are filled only if empty
 */
export async function parseResume(
  candidateId: string,
  opts: ParseResumeOptions = {}
): Promise<void> {
  const start = Date.now();

  const candidate = await prisma.candidate.findUnique({
    where: { id: candidateId },
    include: {
      applications: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { job: { select: { title: true } } },
      },
    },
  });

  if (!candidate?.rawResumeText) {
    throw new AiParseError(
      "Candidate has no rawResumeText to parse",
      candidateId,
      "none"
    );
  }

  const jobTitle =
    opts.jobTitle ?? candidate.applications?.[0]?.job?.title ?? "unspecified";

  const promptTemplate = fs.readFileSync(PROMPT_PATH, "utf-8");
  const prompt = renderPrompt(promptTemplate, {
    resume_text: candidate.rawResumeText,
    job_title: jobTitle,
  });

  let result: { content: string; usage: { promptTokens: number; completionTokens: number } };
  const provider = "openai";

  try {
    result = await llmClient.chat(prompt, {
      temperature: 0,
      maxTokens: 3000,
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
      jobTitle,
      durationMs: Date.now() - start,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
    },
    "Resume parsed by AI"
  );

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(result.content);
  } catch {
    logger.warn(
      { operation: "ai.parse", candidateId, rawResponse: result.content.slice(0, 200) },
      "LLM returned invalid JSON"
    );
    throw new ParseValidationError("LLM returned invalid JSON", result.content);
  }

  const validated = ParsedResumeSchema.safeParse(parsedJson);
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

  const parsed = validated.data;

  // Step 4: merge, not replace.
  const existing = await prisma.candidateProfile.findUnique({ where: { candidateId } });
  const locked = opts.force ? [] : parseLockedFields(existing?.adminEditedFields);
  const merged = mergeParsedProfile(parsed, locked);
  const now = new Date();

  await prisma.candidateProfile.upsert({
    where: { candidateId },
    update: {
      ...merged,
      parsedAt: now,
      ...(opts.force ? { adminEditedFields: "[]" } : {}),
    },
    create: {
      candidateId,
      ...merged,
      parsedAt: now,
      adminEditedFields: "[]",
    },
  });

  // Candidate person fields — only when empty on the Candidate row.
  const updates: Record<string, string> = {};
  if (!candidate.phone && parsed.phone) updates.phone = parsed.phone;
  if (!candidate.linkedinUrl && parsed.linkedinUrl) updates.linkedinUrl = parsed.linkedinUrl;
  if (!candidate.githubUrl && parsed.githubUrl) updates.githubUrl = parsed.githubUrl;
  if (!candidate.location && parsed.location) updates.location = parsed.location;

  if (Object.keys(updates).length > 0) {
    await prisma.candidate.update({ where: { id: candidateId }, data: updates });
  }

  logger.info(
    { operation: "ai.parse", candidateId, lockedFields: locked, force: !!opts.force },
    "CandidateProfile merged"
  );
}

// ─── Response helper (shared by the candidate routes) ────────────────────────

/**
 * Parse every JSON-string column of a CandidateProfile row for API responses
 * (spec/api.md → "JSON-string fields"). Returns null for a missing profile.
 */
export function parseProfileJson<
  T extends {
    skills: string;
    programmingLanguages: string;
    frameworksTools: string;
    certifications: string;
    notableProjects: string;
    experienceEntries: string;
    educationEntries: string;
    adminEditedFields: string;
  },
>(profile: T | null) {
  if (!profile) return null;
  const arr = (raw: string): unknown[] => {
    try {
      const v = JSON.parse(raw) as unknown;
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  };
  return {
    ...profile,
    skills: arr(profile.skills) as string[],
    programmingLanguages: arr(profile.programmingLanguages) as string[],
    frameworksTools: arr(profile.frameworksTools) as string[],
    certifications: arr(profile.certifications) as string[],
    notableProjects: arr(profile.notableProjects) as NotableProject[],
    experienceEntries: arr(profile.experienceEntries) as ExperienceEntry[],
    educationEntries: arr(profile.educationEntries) as EducationEntry[],
    adminEditedFields: arr(profile.adminEditedFields) as string[],
  };
}
