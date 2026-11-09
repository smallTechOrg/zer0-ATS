import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { deleteFile } from "@/lib/files/storage";
import { webViewLinkFor } from "@/lib/google/drive";
import { parseProfileJson } from "@/lib/ai/parse-resume";
import { PRIORITIES, type CriteriaScores, type FormAnswer } from "@/types/prisma-json";

const UpdateCandidateSchema = z
  .object({
    firstName: z.string().min(1).optional(),
    lastName: z.string().min(1).optional(),
    phone: z.string().nullable().optional(),
    linkedinUrl: z.string().url().nullable().optional(),
    githubUrl: z.string().url().nullable().optional(),
    location: z.string().nullable().optional(),
    priority: z.enum(PRIORITIES).nullable().optional(),
    nextFollowUpDate: z.string().datetime({ offset: true }).nullable().optional(),
    recruiterNotes: z.string().nullable().optional(),
  })
  .strict();

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** webViewLink built from the stored file id — no API call. */
function driveViewLink(fileId: string | null): string | null {
  return fileId ? webViewLinkFor(fileId, "file") : null;
}

function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  const candidate = await prisma.candidate.findUnique({
    where: { id },
    include: {
      profile: true,
      applications: {
        include: {
          job: true,
          score: true,
          stageHistory: { orderBy: { changedAt: "asc" } },
          emailLogs: { orderBy: { sentAt: "desc" } },
          formResponse: true,
          feedbacks: { orderBy: { submittedAt: "asc" } },
          syncSnapshot: { select: { syncedAt: true, masterRowIndex: true } },
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!candidate) {
    return err("NOT_FOUND", `Candidate ${id} not found`, 404);
  }

  return ok({
    ...candidate,
    profile: parseProfileJson(candidate.profile),
    applications: candidate.applications.map(({ syncSnapshot, ...app }) => ({
      ...app,
      sync: {
        lastSyncAt: app.job.lastSyncAt,
        snapshotAt: syncSnapshot?.syncedAt ?? null,
        masterRowIndex: syncSnapshot?.masterRowIndex ?? null,
      },
      formResponse: app.formResponse
        ? { ...app.formResponse, answers: parseJsonSafe<FormAnswer[]>(app.formResponse.answers, []) }
        : null,
      feedbacks: app.feedbacks.map((f) => ({
        ...f,
        criteriaScores: parseJsonSafe<CriteriaScores>(f.criteriaScores, {}),
      })),
    })),
    driveLinks: {
      resume: driveViewLink(candidate.resumeDriveFileId),
      coverLetter: driveViewLink(candidate.coverLetterDriveFileId),
    },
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

  const parsed = UpdateCandidateSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const existing = await prisma.candidate.findUnique({ where: { id } });
  if (!existing) {
    return err("NOT_FOUND", `Candidate ${id} not found`, 404);
  }

  const { nextFollowUpDate, ...rest } = parsed.data;
  const candidate = await prisma.candidate.update({
    where: { id },
    data: {
      ...rest,
      ...(nextFollowUpDate !== undefined
        ? { nextFollowUpDate: nextFollowUpDate === null ? null : new Date(nextFollowUpDate) }
        : {}),
    },
    include: { profile: true },
  });

  logger.info({ operation: "candidate.update", candidateId: id }, "Candidate updated");

  return ok({
    ...candidate,
    profile: parseProfileJson(candidate.profile),
  });
}

export async function DELETE(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  const candidate = await prisma.candidate.findUnique({
    where: { id },
    include: { applications: { select: { syncSnapshot: { select: { masterRowIndex: true } } } } },
  });
  if (!candidate) {
    return err("NOT_FOUND", `Candidate ${id} not found`, 404);
  }

  // Sheet rows are never touched by a delete; report how many remain.
  const sheetRowsRetained = candidate.applications.filter(
    (app) => app.syncSnapshot?.masterRowIndex != null
  ).length;

  // Delete files from storage (Drive keys are trashed by the adapter). Failures are logged, not fatal.
  const keys: Array<{ kind: "resume" | "coverLetter"; key: string }> = [];
  if (candidate.resumeUrl) keys.push({ kind: "resume", key: candidate.resumeUrl });
  if (candidate.coverLetterUrl) keys.push({ kind: "coverLetter", key: candidate.coverLetterUrl });
  for (const { kind, key } of keys) {
    try {
      await deleteFile(key);
    } catch (error) {
      logger.warn(
        { operation: "candidate.delete", candidateId: id, file: kind, errorMessage: String(error) },
        "Stored file could not be deleted"
      );
    }
  }

  await prisma.candidate.delete({ where: { id } });

  logger.info({ operation: "candidate.delete", candidateId: id, sheetRowsRetained }, "Candidate deleted");
  return ok({ deleted: true, sheetRowsRetained });
}
