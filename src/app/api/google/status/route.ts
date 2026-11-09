import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { getConnectionSummary, GoogleNotConnectedError } from "@/lib/google/auth";
import { getFile } from "@/lib/google/drive";

/**
 * GET /api/google/status — connection health. Never throws for Google
 * failures: they surface as rootFolderReachable=false + error text.
 */
export async function GET(_req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (response) {
    return response as NextResponse;
  }

  const [summary, row] = await Promise.all([
    getConnectionSummary(),
    prisma.orgSettings.findUnique({ where: { id: "singleton" }, select: { hiringRootFolderId: true } }),
  ]);
  const hiringRootFolderId = row?.hiringRootFolderId ?? null;

  let connected = summary.connected;
  let rootFolderReachable = false;
  let rootFolderName: string | null = null;
  let error: string | null = null;

  if (!summary.configured) {
    error = "Google OAuth client is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)";
  } else if (!connected) {
    error = null;
  } else if (!hiringRootFolderId) {
    error = "Hiring root folder is not set";
  } else {
    try {
      const file = await getFile(hiringRootFolderId);
      rootFolderReachable = true;
      rootFolderName = file.name;
    } catch (e) {
      if (e instanceof GoogleNotConnectedError) {
        // TOKEN_REVOKED clears the connection inside getAuthorizedClient().
        connected = e.reason === "SECRET_ROTATED" ? connected : false;
        error = e.message;
      } else {
        error = e instanceof Error ? e.message : String(e);
      }
      logger.warn({ operation: "google.status", errorMessage: error }, "Google status check failed");
    }
  }

  return ok({
    configured: summary.configured,
    connected,
    email: connected ? summary.email : null,
    scopes: connected ? summary.scopes : [],
    expiresAt: connected ? summary.expiresAt : null,
    hiringRootFolderId,
    rootFolderReachable,
    rootFolderName,
    error,
  });
}
