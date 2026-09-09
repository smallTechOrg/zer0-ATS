import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { JOB_STATUSES, PIPELINE_STAGES, type JobStatus, type PipelineStage } from "@/types/prisma-json";
import { extractFileId } from "@/lib/google/drive";
import { isSyncReady, lastSyncSummaryFromReport, type LastSyncSummary } from "@/lib/google/job-sync-state";
import { linkJobFolder, LinkValidationError, type LinkDriveResult } from "@/lib/google/link-job-folder";

const CreateJobSchema = z.object({
  title: z.string().min(1, "Title is required").max(200, "Title must be at most 200 characters"),
  description: z.string().optional(),
  screeningFormUrl: z.string().url("screeningFormUrl must be a valid URL").optional(),
  calendlyUrl: z.string().url("calendlyUrl must be a valid URL").optional(),
  assignmentText: z.string().optional(),
  // ID or Drive URL; when present the job is linked (link-drive logic) right after creation.
  driveFolderId: z.string().min(1).optional(),
});

type ByStage = Record<PipelineStage, number>;
type DriveLinkOutcome = LinkDriveResult | { ok: false; error: string } | null;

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
      resumesFolderId: true,
      submissionsFolderId: true,
      feedbacksFolderId: true,
      trackerSheetId: true,
      masterTabName: true,
      statusTabName: true,
      responsesTabName: true,
      lastSyncAt: true,
      lastSyncRunId: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  // One groupBy for every listed job (archived applications excluded); zero-filled below.
  const jobIds = jobs.map((j) => j.id);
  const grouped =
    jobIds.length === 0
      ? []
      : await prisma.application.groupBy({
          by: ["jobId", "stage"],
          where: { jobId: { in: jobIds }, archivedAt: null },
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

  // One findMany for every referenced last run.
  const runIds = jobs.map((j) => j.lastSyncRunId).filter((id): id is string => Boolean(id));
  const runs =
    runIds.length === 0
      ? []
      : await prisma.syncRun.findMany({ where: { id: { in: runIds } }, select: { id: true, report: true } });
  const summaryByRun = new Map<string, LastSyncSummary | null>(
    runs.map((r) => [r.id, lastSyncSummaryFromReport(r.report)])
  );

  const items = jobs.map((job) => {
    const byStage = byJob.get(job.id) ?? zeroStages();
    const applications = Object.values(byStage).reduce((a, b) => a + b, 0);
    return {
      ...job,
      syncReady: isSyncReady(job),
      lastSyncSummary: job.lastSyncRunId ? (summaryByRun.get(job.lastSyncRunId) ?? null) : null,
      _count: { applications, byStage },
    };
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

  const { title, description, screeningFormUrl, calendlyUrl, assignmentText } = parsed.data;

  let driveFolderId: string | undefined;
  if (parsed.data.driveFolderId !== undefined) {
    const extracted = extractFileId(parsed.data.driveFolderId);
    if (!extracted) return err("VALIDATION_ERROR", "driveFolderId is not a Drive folder ID or URL", 422);
    driveFolderId = extracted;
  }

  const created = await prisma.job.create({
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
  });
  logger.info({ operation: "job.create", jobId: created.id }, "Job created");

  // Google failures never undo the create: the job exists, the link can be retried.
  let driveLink: DriveLinkOutcome = null;
  if (driveFolderId) {
    try {
      driveLink = await linkJobFolder(created.id, driveFolderId, { createMissing: true });
    } catch (e) {
      const error = e instanceof LinkValidationError || e instanceof Error ? e.message : String(e);
      logger.warn({ operation: "job.linkDrive", jobId: created.id, driveFolderId, errorMessage: error }, "Drive link failed");
      driveLink = { ok: false, error };
    }
  }

  const job = await prisma.job.findUnique({ where: { id: created.id }, include: { scoringCriteria: true } });
  return ok({ job, driveLink }, 201);
}
