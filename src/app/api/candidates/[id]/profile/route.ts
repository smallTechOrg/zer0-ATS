import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { parseProfileJson, PROFILE_LOCKABLE_FIELDS } from "@/lib/ai/parse-resume";
import { EDUCATION_LEVELS, EXPERIENCE_LEVELS } from "@/types/prisma-json";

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

const NotableProjectSchema = z.object({
  name: z.string().min(1),
  description: z.string().nullable(),
  url: z.string().nullable(),
});

const UpdateProfileSchema = z
  .object({
    skills: z.array(z.string()).optional(),
    totalExperienceYears: z.number().min(0).max(60).optional(),
    experienceEntries: z.array(ExperienceEntrySchema).optional(),
    educationEntries: z.array(EducationEntrySchema).optional(),
    educationLevel: z.enum(EDUCATION_LEVELS).optional(),
    currentTitle: z.string().nullable().optional(),
    summary: z.string().nullable().optional(),
    currentEmployer: z.string().nullable().optional(),
    relevantExperienceYears: z.number().min(0).max(60).nullable().optional(),
    experienceLevel: z.enum(EXPERIENCE_LEVELS).nullable().optional(),
    degree: z.string().nullable().optional(),
    fieldOfStudy: z.string().nullable().optional(),
    institution: z.string().nullable().optional(),
    graduationYear: z.number().int().min(1950).max(2100).nullable().optional(),
    cgpa: z.string().nullable().optional(),
    programmingLanguages: z.array(z.string()).optional(),
    frameworksTools: z.array(z.string()).optional(),
    certifications: z.array(z.string()).optional(),
    notableProjects: z.array(NotableProjectSchema).optional(),
  })
  .strict();

const JSON_FIELDS = new Set([
  "skills",
  "experienceEntries",
  "educationEntries",
  "programmingLanguages",
  "frameworksTools",
  "certifications",
  "notableProjects",
]);

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * PUT /api/candidates/[id]/profile — partial admin edit of CandidateProfile.
 * Creates the row if absent; every key present is added to adminEditedFields
 * so a later AI parse never overwrites it. Does not re-score.
 */
export async function PUT(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = UpdateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const candidate = await prisma.candidate.findUnique({
    where: { id },
    include: { profile: true },
  });
  if (!candidate) {
    return err("NOT_FOUND", `Candidate ${id} not found`, 404);
  }

  // Build the write payload: JSON columns stringified, scalars as-is.
  const data: Record<string, unknown> = {};
  const editedKeys: string[] = [];
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value === undefined) continue;
    if (!(PROFILE_LOCKABLE_FIELDS as readonly string[]).includes(key)) continue;
    data[key] = JSON_FIELDS.has(key) ? JSON.stringify(value) : value;
    editedKeys.push(key);
  }

  let existingEdited: string[] = [];
  if (candidate.profile) {
    try {
      const v = JSON.parse(candidate.profile.adminEditedFields) as unknown;
      existingEdited = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      existingEdited = [];
    }
  }
  const adminEditedFields = JSON.stringify(Array.from(new Set([...existingEdited, ...editedKeys])));

  const profile = await prisma.candidateProfile.upsert({
    where: { candidateId: id },
    update: { ...data, adminEditedFields },
    create: { candidateId: id, ...data, adminEditedFields },
  });

  logger.info(
    { operation: "candidate.profile.update", candidateId: id, editedKeys },
    "CandidateProfile edited by admin"
  );

  return ok(parseProfileJson(profile));
}
