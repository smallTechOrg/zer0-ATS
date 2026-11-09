/**
 * Google OAuth 2.0 connection for the single Workspace user (Phase 5).
 *
 * Client credentials come from env (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET);
 * the connection (refresh/access tokens, email, scopes) lives encrypted in the
 * OrgSettings singleton. Tokens are never logged.
 */
import { google, type Auth } from "googleapis";
import { prisma } from "@/lib/prisma";
import { config, googleClientCredentials } from "@/lib/config";
import { CryptoError, decrypt, encrypt } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import { countApiCall } from "@/lib/google/api-counter";
import {
  GoogleApiError,
  GoogleNotConfiguredError,
  GoogleNotConnectedError,
  googleErrorMessage,
  googleErrorStatus,
  isInvalidGrant,
  toGoogleApiError,
} from "@/lib/google/errors";

export { GoogleApiError, GoogleNotConfiguredError, GoogleNotConnectedError } from "@/lib/google/errors";

export type OAuth2Client = Auth.OAuth2Client;

export const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/userinfo.email",
] as const;

/** Refresh when the access token expires within this window. */
const REFRESH_SKEW_MS = 60_000;
const SINGLETON = "singleton";

export interface ConnectionTokens {
  refreshToken: string;
  accessToken: string;
  expiresAt: Date;
  scopes: string[];
  email: string;
}

export interface ConnectionSummary {
  configured: boolean;
  connected: boolean;
  email: string | null;
  scopes: string[];
  expiresAt: string | null;
  connectedAt: string | null;
}

/** Thrown by exchangeCode() for flow-level problems the callback maps to a redirect reason. */
export class GoogleOAuthFlowError extends Error {
  readonly reason: "NO_REFRESH_TOKEN" | "EXCHANGE_FAILED";
  constructor(reason: "NO_REFRESH_TOKEN" | "EXCHANGE_FAILED", message: string) {
    super(message);
    this.name = "GoogleOAuthFlowError";
    this.reason = reason;
  }
}

// ─── Client credentials / URLs ───────────────────────────────────────────────

function requireCredentials(): { clientId: string; clientSecret: string } {
  const creds = googleClientCredentials();
  if (!creds) throw new GoogleNotConfiguredError();
  return creds;
}

export function oauthRedirectUri(): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? config.NEXT_PUBLIC_APP_URL).replace(/\/+$/, "");
  return `${base}/api/google/oauth/callback`;
}

function newClient(): OAuth2Client {
  const { clientId, clientSecret } = requireCredentials();
  return new google.auth.OAuth2(clientId, clientSecret, oauthRedirectUri());
}

export function buildAuthUrl(state: string, loginHint?: string | null): string {
  const client = newClient();
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: true,
    scope: [...GOOGLE_SCOPES],
    state,
    ...(loginHint ? { login_hint: loginHint } : {}),
  });
}

/** Scopes from GOOGLE_SCOPES that are not in `granted`. */
export function missingScopes(granted: readonly string[]): string[] {
  const set = new Set(granted);
  return GOOGLE_SCOPES.filter((s) => !set.has(s));
}

function parseScopes(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

// ─── Code exchange (callback) ────────────────────────────────────────────────

export async function exchangeCode(code: string): Promise<ConnectionTokens> {
  const client = newClient();
  countApiCall("oauth", "token");
  let tokens: Auth.Credentials;
  try {
    tokens = (await client.getToken(code)).tokens;
  } catch (e) {
    logger.warn(
      { operation: "google.oauth.token", status: googleErrorStatus(e), errorMessage: googleErrorMessage(e) },
      "OAuth code exchange failed"
    );
    throw new GoogleOAuthFlowError("EXCHANGE_FAILED", googleErrorMessage(e));
  }
  if (!tokens.refresh_token) {
    throw new GoogleOAuthFlowError(
      "NO_REFRESH_TOKEN",
      "Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and connect again."
    );
  }
  if (!tokens.access_token) {
    throw new GoogleOAuthFlowError("EXCHANGE_FAILED", "Google did not return an access token");
  }
  client.setCredentials(tokens);

  countApiCall("oauth", "userinfo");
  let email: string | null | undefined;
  try {
    const { data } = await google.oauth2({ version: "v2", auth: client }).userinfo.get();
    email = data.email;
  } catch (e) {
    throw new GoogleOAuthFlowError("EXCHANGE_FAILED", `Could not read account email: ${googleErrorMessage(e)}`);
  }
  if (!email) throw new GoogleOAuthFlowError("EXCHANGE_FAILED", "Google did not return the account email");

  const scopes = (tokens.scope ?? "").split(/\s+/).filter(Boolean);
  const expiresAt = tokens.expiry_date ? new Date(tokens.expiry_date) : new Date(Date.now() + 3600_000);
  return { refreshToken: tokens.refresh_token, accessToken: tokens.access_token, expiresAt, scopes, email };
}

/** Persist a freshly exchanged connection into the OrgSettings singleton. */
export async function saveConnection(tokens: ConnectionTokens): Promise<void> {
  const data = {
    googleRefreshToken: encrypt(tokens.refreshToken),
    googleAccessToken: encrypt(tokens.accessToken),
    googleTokenExpiresAt: tokens.expiresAt,
    googleConnectedEmail: tokens.email,
    googleScopes: JSON.stringify(tokens.scopes),
    googleConnectedAt: new Date(),
  };
  await prisma.orgSettings.upsert({
    where: { id: SINGLETON },
    create: { id: SINGLETON, ...data },
    update: data,
  });
  invalidateClientCache();
  logger.info({ operation: "google.oauth.connect", email: tokens.email, scopes: tokens.scopes }, "Google connected");
}

// ─── Authorised client (cached per refresh token) ────────────────────────────

let cached: { refreshToken: string; client: OAuth2Client } | null = null;

export function invalidateClientCache(): void {
  cached = null;
}

const CLEARED_FIELDS = {
  googleRefreshToken: null,
  googleAccessToken: null,
  googleTokenExpiresAt: null,
  googleConnectedEmail: null,
  googleScopes: "[]",
  googleConnectedAt: null,
};

async function clearConnectionFields(): Promise<void> {
  invalidateClientCache();
  await prisma.orgSettings.update({ where: { id: SINGLETON }, data: CLEARED_FIELDS });
}

async function persistAccessToken(
  accessToken: string,
  expiryDate: number | null | undefined,
  refreshToken?: string | null
): Promise<void> {
  await prisma.orgSettings.update({
    where: { id: SINGLETON },
    data: {
      googleAccessToken: encrypt(accessToken),
      googleTokenExpiresAt: expiryDate ? new Date(expiryDate) : null,
      ...(refreshToken ? { googleRefreshToken: encrypt(refreshToken) } : {}),
    },
  });
}

function decryptOrRotated(payload: string): string {
  try {
    return decrypt(payload);
  } catch (e) {
    if (e instanceof CryptoError) throw new GoogleNotConnectedError("SECRET_ROTATED");
    throw e;
  }
}

/**
 * The OAuth2 client for all Drive/Sheets/Docs calls. Refreshes the access
 * token when it is missing or expires within 60 s and persists the rotation.
 */
export async function getAuthorizedClient(): Promise<OAuth2Client> {
  requireCredentials();
  const row = await prisma.orgSettings.findUnique({ where: { id: SINGLETON } });
  if (!row || !row.googleRefreshToken) throw new GoogleNotConnectedError("NOT_CONNECTED");

  const refreshToken = decryptOrRotated(row.googleRefreshToken);
  const accessToken = row.googleAccessToken ? decryptOrRotated(row.googleAccessToken) : null;
  const expiresAt = row.googleTokenExpiresAt;

  let client: OAuth2Client;
  if (cached && cached.refreshToken === refreshToken) {
    client = cached.client;
  } else {
    client = newClient();
    let lastPersisted: string | null = null;
    client.on("tokens", (tokens) => {
      // Auto-refresh performed by googleapis mid-call: keep the DB in step.
      if (!tokens.access_token || tokens.access_token === lastPersisted) return;
      lastPersisted = tokens.access_token;
      persistAccessToken(tokens.access_token, tokens.expiry_date, tokens.refresh_token).catch((e: unknown) => {
        logger.warn(
          { operation: "google.oauth.persist", errorMessage: googleErrorMessage(e) },
          "Could not persist rotated token"
        );
      });
    });
    cached = { refreshToken, client };
  }

  client.setCredentials({
    refresh_token: refreshToken,
    access_token: accessToken ?? undefined,
    expiry_date: expiresAt ? expiresAt.getTime() : undefined,
  });

  const needsRefresh = !accessToken || !expiresAt || expiresAt.getTime() < Date.now() + REFRESH_SKEW_MS;
  if (!needsRefresh) return client;

  countApiCall("oauth", "refresh");
  const started = Date.now();
  let credentials: Auth.Credentials;
  try {
    credentials = (await client.refreshAccessToken()).credentials;
  } catch (e) {
    if (isInvalidGrant(e)) {
      logger.warn(
        { operation: "google.oauth.refresh", errorCode: "invalid_grant" },
        "Refresh token rejected — connection cleared"
      );
      await clearConnectionFields();
      throw new GoogleNotConnectedError("TOKEN_REVOKED");
    }
    throw toGoogleApiError("oauth", "refresh", e);
  }
  if (!credentials.access_token) {
    throw new GoogleApiError("oauth", "refresh", "Token refresh returned no access token");
  }
  client.setCredentials({ ...credentials, refresh_token: credentials.refresh_token ?? refreshToken });
  await persistAccessToken(credentials.access_token, credentials.expiry_date, credentials.refresh_token);
  if (credentials.refresh_token && credentials.refresh_token !== refreshToken) {
    cached = { refreshToken: credentials.refresh_token, client };
  }
  logger.info(
    { operation: "google.oauth.refresh", durationMs: Date.now() - started, expiresAt: credentials.expiry_date ?? null },
    "Google access token refreshed"
  );
  return client;
}

// ─── Connection state ────────────────────────────────────────────────────────

export async function isConnected(): Promise<boolean> {
  const row = await prisma.orgSettings.findUnique({
    where: { id: SINGLETON },
    select: { googleRefreshToken: true },
  });
  return Boolean(row?.googleRefreshToken);
}

export async function getConnectionSummary(): Promise<ConnectionSummary> {
  const configured = googleClientCredentials() !== null;
  const row = await prisma.orgSettings.findUnique({ where: { id: SINGLETON } });
  const connected = Boolean(row?.googleRefreshToken);
  return {
    configured,
    connected,
    email: connected ? (row?.googleConnectedEmail ?? null) : null,
    scopes: connected ? parseScopes(row?.googleScopes) : [],
    expiresAt: connected && row?.googleTokenExpiresAt ? row.googleTokenExpiresAt.toISOString() : null,
    connectedAt: connected && row?.googleConnectedAt ? row.googleConnectedAt.toISOString() : null,
  };
}

/** Best-effort token revoke, then clear the six Google fields. */
export async function disconnect(): Promise<void> {
  const row = await prisma.orgSettings.findUnique({ where: { id: SINGLETON } });
  if (!row) {
    invalidateClientCache();
    return;
  }
  if (row.googleRefreshToken) {
    let refreshToken: string | null = null;
    try {
      refreshToken = decrypt(row.googleRefreshToken);
    } catch {
      refreshToken = null; // SECRET_ROTATED — nothing to revoke
    }
    const creds = googleClientCredentials();
    if (refreshToken && creds) {
      try {
        countApiCall("oauth", "revoke");
        await new google.auth.OAuth2(creds.clientId, creds.clientSecret, oauthRedirectUri()).revokeToken(refreshToken);
      } catch (e) {
        logger.warn(
          { operation: "google.oauth.revoke", errorMessage: googleErrorMessage(e) },
          "Token revoke failed (ignored)"
        );
      }
    }
  }
  await clearConnectionFields();
  logger.info({ operation: "google.oauth.disconnect" }, "Google disconnected");
}
