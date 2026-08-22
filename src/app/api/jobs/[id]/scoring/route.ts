import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

const ScoringCriteriaSchema = z.object({
  skillsWeight: z.number().min(0).max(1),
  experienceWeight: z.number().min(0).max(1),
  educationWeight: z.number().min(0).max(1),
  relevanceWeight: z.number().min(0).max(1),
  requiredSkills: z.array(z.string()).optional(),
  preferredSkills: z.array(z.string()).optional(),
  minExperienceYears: z.number().min(0).nullable().optional(),
  minEducationLevel: z
    .enum(["NONE", "ASSOCIATE", "BACHELOR", "MASTER", "PHD"])
    .optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  const job = await prisma.job.findUnique({ where: { id } });
  if (!job) {
    return err("NOT_FOUND", `Job ${id} not found`, 404);
  }

  const criteria = await prisma.scoringCriteria.findUnique({
    where: { jobId: id },
  });

  if (!criteria) {
    // Return defaults
    return ok({
      jobId: id,
      skillsWeight: 0.3,
      experienceWeight: 0.25,
      educationWeight: 0.2,
      relevanceWeight: 0.25,
      requiredSkills: [],
      preferredSkills: [],
      minExperienceYears: null,
      minEducationLevel: "NONE",
    });
  }

  return ok({
    ...criteria,
    requiredSkills: JSON.parse(criteria.requiredSkills) as string[],
    preferredSkills: JSON.parse(criteria.preferredSkills) as string[],
  });
}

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

  const parsed = ScoringCriteriaSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const job = await prisma.job.findUnique({ where: { id } });
  if (!job) {
    return err("NOT_FOUND", `Job ${id} not found`, 404);
  }

  // Validate weights sum to 1.0 (±0.001)
  const { skillsWeight, experienceWeight, educationWeight, relevanceWeight } = parsed.data;
  const sum = skillsWeight + experienceWeight + educationWeight + relevanceWeight;
  if (Math.abs(sum - 1.0) > 0.001) {
    return err(
      "VALIDATION_ERROR",
      `Weights must sum to 1.0 (got ${sum.toFixed(4)})`,
      422
    );
  }

  const criteria = await prisma.scoringCriteria.upsert({
    where: { jobId: id },
    update: {
      skillsWeight,
      experienceWeight,
      educationWeight,
      relevanceWeight,
      requiredSkills: JSON.stringify(parsed.data.requiredSkills ?? []),
      preferredSkills: JSON.stringify(parsed.data.preferredSkills ?? []),
      minExperienceYears: parsed.data.minExperienceYears ?? null,
      minEducationLevel: parsed.data.minEducationLevel ?? "NONE",
    },
    create: {
      jobId: id,
      skillsWeight,
      experienceWeight,
      educationWeight,
      relevanceWeight,
      requiredSkills: JSON.stringify(parsed.data.requiredSkills ?? []),
      preferredSkills: JSON.stringify(parsed.data.preferredSkills ?? []),
      minExperienceYears: parsed.data.minExperienceYears ?? null,
      minEducationLevel: parsed.data.minEducationLevel ?? "NONE",
    },
  });

  logger.info({ operation: "scoring.update", jobId: id }, "Scoring criteria updated");

  return ok({
    ...criteria,
    requiredSkills: JSON.parse(criteria.requiredSkills) as string[],
    preferredSkills: JSON.parse(criteria.preferredSkills) as string[],
  });
}
