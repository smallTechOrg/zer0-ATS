import { getIronSession, type IronSession } from "iron-session";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

export interface SessionData {
  isAdmin?: boolean;
  /** Nonce for the in-flight Google OAuth flow (set by /api/google/oauth/start). */
  googleOauthState?: { value: string; expiresAt: number };
}

export const SESSION_OPTIONS = {
  cookieName: "zer0-ats-session",
  // NOTE: password is read at call time, not at module load, so we don't
  // import config here (avoids loading config in middleware/edge contexts).
  get password(): string {
    const secret = process.env.SESSION_SECRET;
    if (!secret || secret.length < 32) {
      throw new Error("SESSION_SECRET must be set and at least 32 characters");
    }
    return secret;
  },
  cookieOptions: {
    secure: process.env.NODE_ENV === "production",
    httpOnly: true,
    sameSite: "lax" as const,
    maxAge: 60 * 60 * 24 * 7, // 7 days
  },
} as const;

/**
 * Get the iron-session from Next.js server context (server components,
 * server actions, route handlers that use next/headers cookies).
 */
export async function getSession(): Promise<IronSession<SessionData>> {
  const cookieStore = await cookies();
  return getIronSession<SessionData>(cookieStore, {
    cookieName: SESSION_OPTIONS.cookieName,
    password: SESSION_OPTIONS.password,
    cookieOptions: SESSION_OPTIONS.cookieOptions,
  });
}

/**
 * Get the iron-session from a NextRequest/NextResponse pair.
 * Use this inside route handlers that need to SET the session cookie.
 */
export async function getSessionFromRequest(
  req: NextRequest,
  res: NextResponse
): Promise<IronSession<SessionData>> {
  return getIronSession<SessionData>(req, res, {
    cookieName: SESSION_OPTIONS.cookieName,
    password: SESSION_OPTIONS.password,
    cookieOptions: SESSION_OPTIONS.cookieOptions,
  });
}

/**
 * Require an authenticated admin session. Throws a Response with 401 status
 * if the session is not present. Call inside route handlers.
 *
 * Usage:
 *   const session = await requireAdmin();
 */
export async function requireAdmin(): Promise<IronSession<SessionData>> {
  const session = await getSession();
  if (!session.isAdmin) {
    throw NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Authentication required" } },
      { status: 401 }
    );
  }
  return session;
}
