import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import {
  FeedbackPatchSchema,
  aggregateFeedback,
  serializeFeedback,
} from "@/lib/pipeline/feedback-aggregate";
import { queueFeedbackDocMirror } from "@/lib/google/mirror-feedback-doc";

interface RouteContext {
  params: Promise<{ id: string; fid: string }>;
}

/** Load the feedback row only if it belongs to this application (else 404). */
async function findOwnedFeedback(applicationId: string, fid: string) {
  const row = await prisma.interviewFeedback.findUnique({ where: { id: fid } });
  if (!row || row.applicationId !== applicationId) return null;
  return row;
}

// ─── PUT: partial update ─────────────────────────────────────────────────────

export async function PUT(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id, fid } = await ctx.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = FeedbackPatchSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const existing = await findOwnedFeedback(id, fid);
  if (!existing) {
    return err("NOT_FOUND", `Feedback ${fid} not found on application ${id}`, 404);
  }

  const { interviewerName, rating, criteriaScores, notes, submittedAt } = parsed.data;

  // Renaming must not collide (case-insensitively) with another interviewer on this application.
  if (interviewerName !== undefined && interviewerName.toLowerCase() !== existing.interviewerName.toLowerCase()) {
    const siblings = await prisma.interviewFeedback.findMany({
      where: { applicationId: id, NOT: { id: fid } },
      select: { interviewerName: true },
    });
    const wanted = interviewerName.toLowerCase();
    if (siblings.some((s) => s.interviewerName.toLowerCase() === wanted)) {
      return err("CONFLICT", `Feedback from "${interviewerName}" already exists on this application`, 409);
    }
  }

  const row = await prisma.interviewFeedback.update({
    where: { id: fid },
    data: {
      ...(interviewerName !== undefined ? { interviewerName } : {}),
      ...(rating !== undefined ? { rating } : {}),
      ...(criteriaScores !== undefined ? { criteriaScores: JSON.stringify(criteriaScores) } : {}),
      ...(notes !== undefined ? { notes } : {}),
      ...(submittedAt !== undefined ? { submittedAt: new Date(submittedAt) } : {}),
    },
  });

  queueFeedbackDocMirror(id);

  const all = await prisma.interviewFeedback.findMany({ where: { applicationId: id } });
  return ok({ feedback: serializeFeedback(row), summary: aggregateFeedback(all) });
}

// ─── DELETE ───────────────────────────────────────────────────────────────────

export async function DELETE(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id, fid } = await ctx.params;

  const existing = await findOwnedFeedback(id, fid);
  if (!existing) {
    return err("NOT_FOUND", `Feedback ${fid} not found on application ${id}`, 404);
  }

  await prisma.interviewFeedback.delete({ where: { id: fid } });
  queueFeedbackDocMirror(id);

  const all = await prisma.interviewFeedback.findMany({ where: { applicationId: id } });
  return ok({ deleted: true, summary: aggregateFeedback(all) });
}
