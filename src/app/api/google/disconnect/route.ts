import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { disconnect } from "@/lib/google/auth";
import { googleErrorResponse } from "@/lib/google/errors";

/** POST /api/google/disconnect — best-effort revoke, then clear the connection. */
export async function POST(_req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (response) {
    return response as NextResponse;
  }

  try {
    await disconnect();
    return ok({ ok: true });
  } catch (e) {
    const mapped = googleErrorResponse(e);
    if (mapped) return mapped;
    logger.error(
      { operation: "google.oauth.disconnect", errorMessage: e instanceof Error ? e.message : String(e) },
      "Disconnect failed"
    );
    return err("INTERNAL_ERROR", "Failed to disconnect Google", 500);
  }
}
