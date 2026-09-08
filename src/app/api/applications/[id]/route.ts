import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { aggregateFeedback, serializeFeedback } from "@/lib/pipeline/feedback-aggregate";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const isoDate = z.string().datetime({ offset: true });

// `.strict()` rejects unknown keys, so the removed `manualScore` (Phase 4) yields 422.
const UpdateApplicationSchema = z
  .object({
    manualNotes: z.string().optional().nullable(),
    appliedAt: isoDate.optional(),
    screeningSentAt: isoDate.optional().nullable(),
    formFilledAt: isoDate.optional().nullable(),
    interviewAt: isoDate.optional().nullable(),
  })
  .strict();

// ─── JSON helpers ─────────────────────────────────────────────────────────────

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const driveFileLink = (id: string | null | undefined): string | null =>
  id ? `https://drive.google.com/file/d/${id}/view` : null;
const driveDocLink = (id: string | null | undefined): string | null =>
  id ? `https://docs.google.com/document/d/${id}/edit` : null;

// ─── GET ──────────────────────────────────────────────────────────────────────

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  const application = await prisma.application.findUnique({
    where: { id },
    include: {
      candidate: { include: { profile: true } },
      job: { include: { scoringCriteria: true } },
      score: true,
      stageHistory: { orderBy: { changedAt: "asc" } },
      emailLogs: { orderBy: { sentAt: "desc" } },
      formResponse: true,
      feedbacks: { orderBy: { submittedAt: "asc" } },
    },
  });

  if (!application) {
    return err("NOT_FOUND", `Application ${id} not found`, 404);
  }

  const { candidate, job, formResponse, feedbacks, stageHistory, ...rest } = application;
  const { profile, ...candidateRest } = candidate;
  const { scoringCriteria, ...jobRest } = job;

  const parsedProfile = profile
    ? {
        ...profile,
        skills: parseJson<string[]>(profile.skills, []),
        experienceEntries: parseJson<unknown[]>(profile.experienceEntries, []),
        educationEntries: parseJson<unknown[]>(profile.educationEntries, []),
        programmingLanguages: parseJson<string[]>(profile.programmingLanguages, []),
        frameworksTools: parseJson<string[]>(profile.frameworksTools, []),
        certifications: parseJson<string[]>(profile.certifications, []),
        notableProjects: parseJson<unknown[]>(profile.notableProjects, []),
        adminEditedFields: parseJson<string[]>(profile.adminEditedFields, []),
      }
    : null;

  const parsedCriteria = scoringCriteria
    ? {
        ...scoringCriteria,
        requiredSkills: parseJson<string[]>(scoringCriteria.requiredSkills, []),
        preferredSkills: parseJson<string[]>(scoringCriteria.preferredSkills, []),
      }
    : null;

  // Computed locally (not via email/actions) to keep this route decoupled:
  // an interview happened if it was ever scheduled.
  const wasInterviewed =
    application.interviewAt !== null || stageHistory.some((h) => h.toStage === "INTERVIEW_SCHEDULED");

  return ok({
    ...rest,
    candidate: { ...candidateRest, profile: parsedProfile },
    job: { ...jobRest, scoringCriteria: parsedCriteria },
    stageHistory,
    formResponse: formResponse
      ? { ...formResponse, answers: parseJson<unknown[]>(formResponse.answers, []) }
      : null,
    feedbacks: feedbacks.map(serializeFeedback),
    feedbackSummary: aggregateFeedback(feedbacks),
    wasInterviewed,
    driveLinks: {
      resume: driveFileLink(candidate.resumeDriveFileId),
      coverLetter: driveFileLink(candidate.coverLetterDriveFileId),
      submissionDoc: driveDocLink(application.submissionDocId),
      feedbackDoc: driveDocLink(application.feedbackDocId),
    },
  });
}

// ─── PUT ──────────────────────────────────────────────────────────────────────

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

  const parsed = UpdateApplicationSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const existing = await prisma.application.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    return err("NOT_FOUND", `Application ${id} not found`, 404);
  }

  const { manualNotes, appliedAt, screeningSentAt, formFilledAt, interviewAt } = parsed.data;
  const toDate = (v: string | null | undefined): Date | null | undefined =>
    v === undefined ? undefined : v === null ? null : new Date(v);

  const application = await prisma.application.update({
    where: { id },
    data: {
      ...(manualNotes !== undefined ? { manualNotes } : {}),
      ...(appliedAt !== undefined ? { appliedAt: new Date(appliedAt) } : {}),
      ...(screeningSentAt !== undefined ? { screeningSentAt: toDate(screeningSentAt) } : {}),
      ...(formFilledAt !== undefined ? { formFilledAt: toDate(formFilledAt) } : {}),
      ...(interviewAt !== undefined ? { interviewAt: toDate(interviewAt) } : {}),
    },
    include: { score: true, stageHistory: { orderBy: { changedAt: "asc" } } },
  });

  return ok(application);
}
