import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { JOB_STATUSES, PIPELINE_STAGES, type JobStatus, type PipelineStage } from "@/types/prisma-json";

const CreateJobSchema = z.object({
  title: z.string().min(1, "Title is required").max(200, "Title must be at most 200 characters"),
  description: z.string().optional(),
  screeningFormUrl: z.string().url("screeningFormUrl must be a valid URL").optional(),
  calendlyUrl: z.string().url("calendlyUrl must be a valid URL").optional(),
  assignmentText: z.string().optional(),
  // Stored as-is in Phase 4; Drive linking (extractFileId + link-drive) arrives in Phase 5.
  driveFolderId: z.string().min(1).optional(),
});

type ByStage = Record<PipelineStage, number>;

function zeroStages(): ByStage {
  return Object.fromEntries(PIPELINE_STAGES.map((s) => [s, 0])) as ByStage;
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { searchParams } = new URL(req.url);
  const statusParam = searchParams.get("status");

  if (statusParam && !(JOB_STATUSES as readonly string[]).includes(statusParam)) {
    return err("VALIDATION_ERROR", `Invalid status: ${statusParam}`, 422);
  }
  const status = statusParam as JobStatus | null;

  const jobs = await prisma.job.findMany({
    where: status ? { status } : undefined,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      description: true,
      status: true,
      screeningFormUrl: true,
      calendlyUrl: true,
      driveFolderId: true,
      responsesSheetId: true,
      lastFormSyncAt: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  // One groupBy for every listed job; zero-filled from PIPELINE_STAGES below.
  const jobIds = jobs.map((j) => j.id);
  const grouped =
    jobIds.length === 0
      ? []
      : await prisma.application.groupBy({
          by: ["jobId", "stage"],
          where: { jobId: { in: jobIds } },
          _count: { _all: true },
        });

  const byJob = new Map<string, ByStage>();
  for (const row of grouped) {
    const stages = byJob.get(row.jobId) ?? zeroStages();
    if ((PIPELINE_STAGES as readonly string[]).includes(row.stage)) {
      stages[row.stage as PipelineStage] = row._count._all;
    }
    byJob.set(row.jobId, stages);
  }

  const items = jobs.map((job) => {
    const byStage = byJob.get(job.id) ?? zeroStages();
    const applications = Object.values(byStage).reduce((a, b) => a + b, 0);
    return { ...job, _count: { applications, byStage } };
  });

  return ok({ items, total: items.length });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = CreateJobSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const { title, description, screeningFormUrl, calendlyUrl, assignmentText, driveFolderId } = parsed.data;

  const job = await prisma.job.create({
    data: {
      title,
      description,
      status: "OPEN",
      screeningFormUrl,
      calendlyUrl,
      assignmentText,
      driveFolderId,
      scoringCriteria: {
        create: {
          skillsWeight: 0.3,
          experienceWeight: 0.25,
          educationWeight: 0.2,
          relevanceWeight: 0.25,
          requiredSkills: "[]",
          preferredSkills: "[]",
          minEducationLevel: "NONE",
        },
      },
    },
    include: { scoringCriteria: true },
  });

  logger.info({ operation: "job.create", jobId: job.id }, "Job created");
  // driveLink is always null in Phase 4: no Google calls until Phase 5's link-drive lands.
  return ok({ job, driveLink: null }, 201);
}
