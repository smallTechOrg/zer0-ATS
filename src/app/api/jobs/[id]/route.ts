import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { JOB_STATUSES, PIPELINE_STAGES, type PipelineStage } from "@/types/prisma-json";

/**
 * Accepts a raw Google file/folder ID or a Drive/Docs/Sheets URL and returns
 * the ID. Google IDs are 25+ chars of [-\w]; anything shorter is returned as-is.
 * Phase 5 moves this helper into src/lib/google/.
 */
function extractFileId(input: string): string {
  const match = input.match(/[-\w]{25,}/);
  return match ? match[0] : input;
}

const nullableUrl = (field: string) => z.string().url(`${field} must be a valid URL`).nullable().optional();
const nullableId = z.string().min(1).transform(extractFileId).nullable().optional();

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
  responsesSheetId: nullableId,
  responsesTabName: z.string().min(1).nullable().optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

type DriveLink = { id: string; webViewLink: string } | null;

const folderLink = (id: string | null): DriveLink =>
  id ? { id, webViewLink: `https://drive.google.com/drive/folders/${id}` } : null;
const docLink = (id: string | null): DriveLink =>
  id ? { id, webViewLink: `https://docs.google.com/document/d/${id}/edit` } : null;
const sheetLink = (id: string | null): DriveLink =>
  id ? { id, webViewLink: `https://docs.google.com/spreadsheets/d/${id}` } : null;

async function countByStage(jobId: string): Promise<Record<PipelineStage, number>> {
  const byStage = Object.fromEntries(PIPELINE_STAGES.map((s) => [s, 0])) as Record<PipelineStage, number>;
  const grouped = await prisma.application.groupBy({
    by: ["stage"],
    where: { jobId },
    _count: { _all: true },
  });
  for (const row of grouped) {
    if ((PIPELINE_STAGES as readonly string[]).includes(row.stage)) {
      byStage[row.stage as PipelineStage] = row._count._all;
    }
  }
  return byStage;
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

  // Links are derived from stored IDs only — no Google API calls here.
  const driveLinks = {
    folder: folderLink(job.driveFolderId),
    resumes: folderLink(job.resumesFolderId),
    submissions: folderLink(job.submissionsFolderId),
    feedbacks: folderLink(job.feedbacksFolderId),
    jd: docLink(job.jdDocId),
    sheet: sheetLink(job.responsesSheetId),
  };

  return ok({ ...job, _count: { applications, byStage }, driveLinks });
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
