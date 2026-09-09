import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import {
  FeedbackInputSchema,
  aggregateFeedback,
  serializeFeedback,
} from "@/lib/pipeline/feedback-aggregate";
import { queueFeedbackDocMirror } from "@/lib/google/mirror-feedback-doc";

interface RouteContext {
  params: Promise<{ id: string }>;
}

// ─── GET: list + summary + decision fields ───────────────────────────────────

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;
  const application = await prisma.application.findUnique({
    where: { id },
    select: {
      hiringDecision: true,
      hiringDecisionNotes: true,
      decidedAt: true,
      feedbackDocId: true,
      feedbackDocSyncedAt: true,
      feedbackDocParsedModifiedTime: true,
      feedbacks: { orderBy: { submittedAt: "asc" } },
    },
  });
  if (!application) {
    return err("NOT_FOUND", `Application ${id} not found`, 404);
  }

  const { feedbacks, ...decision } = application;
  return ok({
    items: feedbacks.map(serializeFeedback),
    summary: aggregateFeedback(feedbacks),
    ...decision,
  });
}

// ─── POST: upsert by (application, interviewer name — case-insensitive) ──────

export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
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

  const parsed = FeedbackInputSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const application = await prisma.application.findUnique({
    where: { id },
    select: { id: true, feedbacks: { select: { id: true, interviewerName: true } } },
  });
  if (!application) {
    return err("NOT_FOUND", `Application ${id} not found`, 404);
  }

  const { interviewerName, rating, criteriaScores, notes, submittedAt } = parsed.data;

  // SQLite has no `mode: "insensitive"`; compare in memory (a few rows per application).
  const wanted = interviewerName.toLowerCase();
  const existing = application.feedbacks.find((f) => f.interviewerName.toLowerCase() === wanted);

  const row = existing
    ? await prisma.interviewFeedback.update({
        where: { id: existing.id },
        data: {
          // Keep the original casing of the interviewer name on update.
          rating,
          criteriaScores: JSON.stringify(criteriaScores),
          notes,
          ...(submittedAt ? { submittedAt: new Date(submittedAt) } : {}),
        },
      })
    : await prisma.interviewFeedback.create({
        data: {
          applicationId: id,
          interviewerName,
          rating,
          criteriaScores: JSON.stringify(criteriaScores),
          notes,
          source: "ATS",
          ...(submittedAt ? { submittedAt: new Date(submittedAt) } : {}),
        },
      });

  const all = await prisma.interviewFeedback.findMany({ where: { applicationId: id } });

  // Phase 5: mirror to the "<Name> - Feedback" doc in the background.
  const queued = queueFeedbackDocMirror(id);

  return ok(
    {
      feedback: serializeFeedback(row),
      summary: aggregateFeedback(all),
      created: !existing,
      driveMirror: { queued },
    },
    existing ? 200 : 201
  );
}
