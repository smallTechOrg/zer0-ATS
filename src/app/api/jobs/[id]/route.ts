import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { JOB_STATUSES, PIPELINE_STAGES, type PipelineStage } from "@/types/prisma-json";
import { extractFileId } from "@/lib/google/drive";
import { isSyncReady, jobDriveLinks, lastSyncSummaryFromReport } from "@/lib/google/job-sync-state";

const nullableUrl = (field: string) => z.string().url(`${field} must be a valid URL`).nullable().optional();
// ID or URL → bare ID; short/opaque values (not a Google ID shape) pass through unchanged.
const nullableId = z
  .string()
  .min(1)
  .transform((v) => extractFileId(v) ?? v.trim())
  .nullable()
  .optional();
const nullableTab = z.string().trim().min(1).nullable().optional();

const UpdateJobSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().nullable().optional(),
  status: z.enum(JOB_STATUSES).optional(),
  screeningFormUrl: nullableUrl("screeningFormUrl"),
  calendlyUrl: nullableUrl("calendlyUrl"),
  assignmentText: z.string().nullable().optional(),
  driveFolderId: nullableId,
  resumesFolderId: nullableId,
  submissionsFolderId: nullableId,
  feedbacksFolderId: nullableId,
  jdDocId: nullableId,
  trackerSheetId: nullableId,
  masterTabName: nullableTab,
  statusTabName: nullableTab,
  responsesTabName: nullableTab,
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

async function countByStage(jobId: string): Promise<Record<PipelineStage, number>> {
  const byStage = Object.fromEntries(PIPELINE_STAGES.map((s) => [s, 0])) as Record<PipelineStage, number>;
  const grouped = await prisma.application.groupBy({
    by: ["stage"],
    where: { jobId, archivedAt: null },
    _count: { _all: true },
  });
  for (const row of grouped) {
    if ((PIPELINE_STAGES as readonly string[]).includes(row.stage)) {
      byStage[row.stage as PipelineStage] = row._count._all;
    }
  }
  return byStage;
}

/** The three tab names must be pairwise distinct when set; returns the offending pair or null. */
function duplicateTabNames(tabs: {
  masterTabName: string | null;
  statusTabName: string | null;
  responsesTabName: string | null;
}): string | null {
  const entries = Object.entries(tabs).filter((e): e is [string, string] => Boolean(e[1]));
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      if (entries[i][1] === entries[j][1]) return `${entries[i][0]} and ${entries[j][0]} both point at "${entries[i][1]}"`;
    }
  }
  return null;
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  const job = await prisma.job.findUnique({
    where: { id },
    include: { scoringCriteria: true },
  });

  if (!job) {
    return err("NOT_FOUND", `Job ${id} not found`, 404);
  }

  const byStage = await countByStage(id);
  const applications = Object.values(byStage).reduce((a, b) => a + b, 0);

  const lastRun = job.lastSyncRunId
    ? await prisma.syncRun.findUnique({ where: { id: job.lastSyncRunId }, select: { report: true } })
    : null;

  return ok({
    ...job,
    _count: { applications, byStage },
    syncReady: isSyncReady(job),
    lastSyncSummary: lastRun ? lastSyncSummaryFromReport(lastRun.report) : null,
    // Links are derived from stored IDs only — no Google API calls here.
    driveLinks: jobDriveLinks(job),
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

  const parsed = UpdateJobSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const existing = await prisma.job.findUnique({ where: { id } });
  if (!existing) {
    return err("NOT_FOUND", `Job ${id} not found`, 404);
  }

  const effective = { ...existing, ...parsed.data };
  const dup = duplicateTabNames(effective);
  if (dup) {
    return err("VALIDATION_ERROR", `Tab names must be distinct: ${dup}`, 422);
  }

  const job = await prisma.job.update({
    where: { id },
    data: parsed.data,
    include: { scoringCriteria: true },
  });

  logger.info({ operation: "job.update", jobId: id }, "Job updated");
  return ok(job);
}

export async function DELETE(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  const existing = await prisma.job.findUnique({ where: { id } });
  if (!existing) {
    return err("NOT_FOUND", `Job ${id} not found`, 404);
  }

  const job = await prisma.job.update({
    where: { id },
    data: { status: "ARCHIVED" },
  });

  logger.info({ operation: "job.archive", jobId: id }, "Job archived");
  return ok(job);
}
