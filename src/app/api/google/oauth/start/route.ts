import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { isGoogleConfigured } from "@/lib/config";
import { buildAuthUrl } from "@/lib/google/auth";

const STATE_TTL_MS = 10 * 60 * 1000;

/**
 * GET /api/google/oauth/start — 302 to Google's consent screen.
 * Stores a 32-byte random state nonce in the session (10-minute expiry).
 */
export async function GET(_req: NextRequest): Promise<NextResponse> {
  let session;
  try {
    session = await requireAdmin();
  } catch (response) {
    return response as NextResponse;
  }

  if (!isGoogleConfigured()) {
    return err(
      "GOOGLE_NOT_CONFIGURED",
      "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in the environment",
      400
    );
  }

  const state = randomBytes(32).toString("hex");
  session.googleOauthState = { value: state, expiresAt: Date.now() + STATE_TTL_MS };
  await session.save();

  const row = await prisma.orgSettings.findUnique({
    where: { id: "singleton" },
    select: { googleConnectedEmail: true },
  });

  const url = buildAuthUrl(state, row?.googleConnectedEmail ?? null);
  logger.info({ operation: "google.oauth.start" }, "Redirecting to Google consent");
  return NextResponse.redirect(url, 302);
}
