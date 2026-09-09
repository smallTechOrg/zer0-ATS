import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { googleErrorResponse } from "@/lib/google/errors";
import {
  ApplicationNotFoundError,
  DriveFolderNotLinkedError,
  SubmissionDocExistsError,
  createSubmissionDoc,
} from "@/lib/google/create-submission-doc";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/applications/[id]/submission-doc — create the "<First Last>" doc.
 * Precedence: 404 → 400 DRIVE_FOLDER_NOT_LINKED → 409 GOOGLE_NOT_CONNECTED → 409 CONFLICT → 502.
 */
export async function POST(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (response) {
    return response as NextResponse;
  }

  const { id } = await ctx.params;
  try {
    const result = await createSubmissionDoc(id);
    return ok(result, 201);
  } catch (e) {
    if (e instanceof ApplicationNotFoundError) return err("NOT_FOUND", e.message, 404);
    if (e instanceof DriveFolderNotLinkedError) return err("DRIVE_FOLDER_NOT_LINKED", e.message, 400);
    if (e instanceof SubmissionDocExistsError) {
      return err("CONFLICT", e.message, 409, { docId: e.docId, webViewLink: e.webViewLink });
    }
    const mapped = googleErrorResponse(e);
    if (mapped) return mapped;
    logger.error(
      { operation: "drive.createSubmissionDoc", applicationId: id, errorMessage: e instanceof Error ? e.message : String(e) },
      "Creating submission doc failed"
    );
    return err("INTERNAL_ERROR", "Failed to create submission doc", 500);
  }
}
