import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { logger } from "@/lib/logger";
import { config } from "@/lib/config";
import {
  GoogleOAuthFlowError,
  exchangeCode,
  missingScopes,
  saveConnection,
} from "@/lib/google/auth";

type CallbackReason =
  | "OAUTH_STATE_MISMATCH"
  | "ACCESS_DENIED"
  | "NO_REFRESH_TOKEN"
  | "SCOPES_MISSING"
  | "EXCHANGE_FAILED";

function settingsUrl(query: string): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? config.NEXT_PUBLIC_APP_URL).replace(/\/+$/, "");
  return `${base}/settings?${query}`;
}

function redirectError(reason: CallbackReason): NextResponse {
  return NextResponse.redirect(settingsUrl(`google=error&reason=${reason}`), 302);
}

/**
 * GET /api/google/oauth/callback — reached by Google's redirect. Validates the
 * session state nonce, exchanges the code, stores the connection, and always
 * responds with a 302 back to /settings.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const log = logger.child({ operation: "google.oauth.callback" });
  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const googleError = searchParams.get("error");

  const session = await getSession();
  const stored = session.googleOauthState;
  // The nonce is single-use: clear it before any other outcome.
  if (stored) {
    delete session.googleOauthState;
    await session.save();
  }

  const stateValid = Boolean(stored && state && stored.value === state && stored.expiresAt > Date.now());
  if (!stateValid) {
    log.warn({ errorCode: "OAUTH_STATE_MISMATCH" }, "OAuth state missing, expired or mismatched");
    return redirectError("OAUTH_STATE_MISMATCH");
  }

  if (googleError) {
    log.warn({ errorCode: googleError }, "Google returned an OAuth error");
    return redirectError(googleError === "access_denied" ? "ACCESS_DENIED" : "EXCHANGE_FAILED");
  }
  if (!code) {
    return redirectError("EXCHANGE_FAILED");
  }

  let tokens;
  try {
    tokens = await exchangeCode(code);
  } catch (e) {
    if (e instanceof GoogleOAuthFlowError) {
      log.warn({ errorCode: e.reason, errorMessage: e.message }, "OAuth exchange failed");
      return redirectError(e.reason);
    }
    log.error({ errorMessage: e instanceof Error ? e.message : String(e) }, "OAuth exchange failed");
    return redirectError("EXCHANGE_FAILED");
  }

  const missing = missingScopes(tokens.scopes);
  if (missing.length > 0) {
    log.warn({ errorCode: "SCOPES_MISSING", missing }, "Not all scopes were granted; connection not stored");
    return redirectError("SCOPES_MISSING");
  }

  await saveConnection(tokens);
  return NextResponse.redirect(settingsUrl("google=connected"), 302);
}
