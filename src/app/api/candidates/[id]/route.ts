import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { deleteFile } from "@/lib/files/storage";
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

function driveViewLink(fileId: string | null): string | null {
  return fileId ? `https://drive.google.com/file/d/${fileId}/view` : null;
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
    applications: candidate.applications.map((app) => ({
      ...app,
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

  const candidate = await prisma.candidate.findUnique({ where: { id } });
  if (!candidate) {
    return err("NOT_FOUND", `Candidate ${id} not found`, 404);
  }

  // Delete files from storage (Drive keys are trashed by the adapter)
  if (candidate.resumeUrl) {
    await deleteFile(candidate.resumeUrl).catch(() => null);
  }
  if (candidate.coverLetterUrl) {
    await deleteFile(candidate.coverLetterUrl).catch(() => null);
  }

  await prisma.candidate.delete({ where: { id } });

  logger.info({ operation: "candidate.delete", candidateId: id }, "Candidate deleted");
  return ok({ deleted: true });
}
