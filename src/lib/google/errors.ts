import { NextResponse } from "next/server";
import { err } from "@/lib/api-response";
import { countApiCall, type GoogleApi } from "@/lib/google/api-counter";

export type GoogleNotConnectedReason = "NOT_CONNECTED" | "TOKEN_REVOKED" | "SECRET_ROTATED";

/** GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing from env (deployment problem). */
export class GoogleNotConfiguredError extends Error {
  constructor(message = "Google OAuth client is not configured (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)") {
    super(message);
    this.name = "GoogleNotConfiguredError";
  }
}

/** No valid Google connection in OrgSettings. */
export class GoogleNotConnectedError extends Error {
  readonly reason: GoogleNotConnectedReason;
  constructor(reason: GoogleNotConnectedReason = "NOT_CONNECTED", message?: string) {
    super(message ?? GoogleNotConnectedError.defaultMessage(reason));
    this.name = "GoogleNotConnectedError";
    this.reason = reason;
  }
  static defaultMessage(reason: GoogleNotConnectedReason): string {
    switch (reason) {
      case "TOKEN_REVOKED":
        return "Google rejected the stored token — reconnect";
      case "SECRET_ROTATED":
        return "Stored Google tokens cannot be decrypted (SESSION_SECRET changed) — reconnect";
      default:
        return "Google account is not connected";
    }
  }
}

/** Google returned an error after one retry. */
export class GoogleApiError extends Error {
  readonly api: GoogleApi;
  readonly op: string;
  readonly status?: number;
  constructor(api: GoogleApi, op: string, message: string, status?: number) {
    super(message);
    this.name = "GoogleApiError";
    this.api = api;
    this.op = op;
    this.status = status;
  }
}

/**
 * Map a Google integration error to the spec'd API response, or null when the
 * error is not one of ours (caller falls through to its own handling).
 */
export function googleErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof GoogleNotConfiguredError) {
    return err("GOOGLE_NOT_CONFIGURED", error.message, 400);
  }
  if (error instanceof GoogleNotConnectedError) {
    return err("GOOGLE_NOT_CONNECTED", error.message, 409, { reason: error.reason });
  }
  if (error instanceof GoogleApiError) {
    const hint =
      error.status === 403 && /insufficient/i.test(error.message)
        ? " — reconnect Google and accept all requested permissions"
        : "";
    return err("GOOGLE_API_ERROR", `Google ${error.api} ${error.op} failed: ${error.message}${hint}`, 502, {
      api: error.api,
      op: error.op,
      status: error.status ?? null,
      message: error.message,
    });
  }
  return null;
}

// ─── Shared request wrapper (retry + counting) ───────────────────────────────

interface GaxiosLikeError {
  message?: string;
  code?: string | number;
  status?: number;
  response?: { status?: number; data?: { error?: string | { message?: string; status?: string }; error_description?: string } };
}

function asGaxios(e: unknown): GaxiosLikeError {
  return typeof e === "object" && e !== null ? (e as GaxiosLikeError) : {};
}

/** HTTP status of a googleapis/gaxios error, if any. */
export function googleErrorStatus(e: unknown): number | undefined {
  const g = asGaxios(e);
  if (typeof g.response?.status === "number") return g.response.status;
  if (typeof g.status === "number") return g.status;
  if (typeof g.code === "number") return g.code;
  return undefined;
}

/** Best human-readable message of a googleapis/gaxios error. */
export function googleErrorMessage(e: unknown): string {
  const g = asGaxios(e);
  const data = g.response?.data;
  if (data) {
    if (typeof data.error === "object" && data.error?.message) return data.error.message;
    if (typeof data.error === "string") {
      return data.error_description ? `${data.error}: ${data.error_description}` : data.error;
    }
  }
  if (g.message) return g.message;
  return e instanceof Error ? e.message : String(e);
}

/** True when the error is the OAuth `invalid_grant` (revoked/expired refresh token). */
export function isInvalidGrant(e: unknown): boolean {
  const g = asGaxios(e);
  const data = g.response?.data;
  if (data && typeof data.error === "string" && data.error === "invalid_grant") return true;
  return /invalid_grant/i.test(g.message ?? "");
}

export function toGoogleApiError(api: GoogleApi, op: string, e: unknown): GoogleApiError {
  if (e instanceof GoogleApiError) return e;
  return new GoogleApiError(api, op, googleErrorMessage(e), googleErrorStatus(e));
}

const RETRY_BACKOFF_MS = 1000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryable(status: number | undefined): boolean {
  return status === 429 || (status !== undefined && status >= 500);
}

/**
 * Run one Google API call: counts it (api-counter), retries ONCE on 429/5xx
 * after a 1 s backoff, and converts any remaining failure to GoogleApiError.
 */
export async function withGoogleRetry<T>(api: GoogleApi, op: string, fn: () => Promise<T>): Promise<T> {
  countApiCall(api, op);
  try {
    return await fn();
  } catch (first) {
    const status = googleErrorStatus(first);
    if (!isRetryable(status)) throw toGoogleApiError(api, op, first);
    await sleep(RETRY_BACKOFF_MS);
    countApiCall(api, op);
    try {
      return await fn();
    } catch (second) {
      throw toGoogleApiError(api, op, second);
    }
  }
}
