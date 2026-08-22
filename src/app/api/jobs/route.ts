import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import type { JobStatus } from "@/types/prisma-json";

const CreateJobSchema = z.object({
  title: z.string().min(1, "Title is required"),
  description: z.string().optional(),
});

const JOB_STATUSES: JobStatus[] = ["OPEN", "CLOSED", "ARCHIVED"];

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { searchParams } = new URL(req.url);
  const statusParam = searchParams.get("status");

  if (statusParam && !JOB_STATUSES.includes(statusParam as JobStatus)) {
    return err("VALIDATION_ERROR", `Invalid status: ${statusParam}`, 422);
  }

  const jobs = await prisma.job.findMany({
    where: statusParam ? { status: statusParam } : undefined,
    orderBy: { createdAt: "desc" },
    include: {
      _count: { select: { applications: true } },
      applications: {
        select: { stage: true },
      },
    },
  });

  const result = jobs.map((job) => {
    // Build per-stage count
    const stageCounts: Record<string, number> = {};
    for (const app of job.applications) {
      stageCounts[app.stage] = (stageCounts[app.stage] ?? 0) + 1;
    }
    const { applications: _apps, ...rest } = job;
    return { ...rest, stageCounts };
  });

  return ok(result);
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

  const job = await prisma.job.create({
    data: {
      title: parsed.data.title,
      description: parsed.data.description,
      status: "OPEN",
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
  return ok(job, 201);
}
