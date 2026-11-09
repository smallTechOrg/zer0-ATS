import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { isConnected } from "@/lib/google/auth";
import { googleErrorResponse, GoogleNotConnectedError } from "@/lib/google/errors";
import { mirrorFeedbackDoc } from "@/lib/google/mirror-feedback-doc";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/applications/[id]/feedback-doc — "Write feedback doc now" (synchronous mirror).
 * Precedence: 404 → 400 DRIVE_FOLDER_NOT_LINKED → 409 GOOGLE_NOT_CONNECTED → 502.
 */
export async function POST(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (response) {
    return response as NextResponse;
  }

  const { id } = await ctx.params;
  const application = await prisma.application.findUnique({
    where: { id },
    select: { job: { select: { feedbacksFolderId: true } } },
  });
  if (!application) return err("NOT_FOUND", `Application ${id} not found`, 404);
  if (!application.job.feedbacksFolderId) {
    return err("DRIVE_FOLDER_NOT_LINKED", "Job has no linked Candidate Feedbacks folder — link the job folder first", 400);
  }

  try {
    if (!(await isConnected())) throw new GoogleNotConnectedError();
    const result = await mirrorFeedbackDoc(id);
    if (!result) {
      // Folder/connection were verified above; a null here means state changed underneath us.
      return err("INTERNAL_ERROR", "Feedback doc could not be written", 500);
    }
    return ok({
      docId: result.docId,
      webViewLink: result.webViewLink,
      feedbackDocSyncedAt: result.feedbackDocSyncedAt.toISOString(),
    });
  } catch (e) {
    const mapped = googleErrorResponse(e);
    if (mapped) return mapped;
    logger.error(
      { operation: "drive.mirrorFeedbackDoc", applicationId: id, errorMessage: e instanceof Error ? e.message : String(e) },
      "Writing feedback doc failed"
    );
    return err("INTERNAL_ERROR", "Failed to write feedback doc", 500);
  }
}
