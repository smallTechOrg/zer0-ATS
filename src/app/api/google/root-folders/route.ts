import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { googleErrorResponse } from "@/lib/google/errors";
import { MIME_FOLDER, listChildren, webViewLinkFor } from "@/lib/google/drive";

/** GET /api/google/root-folders — subfolders of the Hiring root with job linkage. */
export async function GET(_req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (response) {
    return response as NextResponse;
  }

  const row = await prisma.orgSettings.findUnique({
    where: { id: "singleton" },
    select: { hiringRootFolderId: true },
  });
  const rootId = row?.hiringRootFolderId;
  if (!rootId) {
    return err("DRIVE_FOLDER_NOT_LINKED", "Set the Hiring root folder in Settings first", 400);
  }

  try {
    const folders = await listChildren(rootId, { mimeType: MIME_FOLDER });
    const ids = folders.map((f) => f.id);
    const jobs = ids.length
      ? await prisma.job.findMany({
          where: { driveFolderId: { in: ids } },
          select: { id: true, driveFolderId: true },
        })
      : [];
    const jobByFolder = new Map(jobs.map((j) => [j.driveFolderId, j.id]));
    return ok({
      folders: folders.map((f) => ({
        id: f.id,
        name: f.name,
        webViewLink: f.webViewLink ?? webViewLinkFor(f.id, "folder"),
        linkedJobId: jobByFolder.get(f.id) ?? null,
      })),
    });
  } catch (e) {
    const mapped = googleErrorResponse(e);
    if (mapped) return mapped;
    logger.error(
      { operation: "google.rootFolders", errorMessage: e instanceof Error ? e.message : String(e) },
      "Listing root folders failed"
    );
    return err("INTERNAL_ERROR", "Failed to list Drive folders", 500);
  }
}
