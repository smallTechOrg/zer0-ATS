import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ── googleapis mock ──────────────────────────────────────────────────────────
const refreshAccessToken = vi.fn();
const revokeToken = vi.fn();
const setCredentials = vi.fn();
const generateAuthUrl = vi.fn(() => "https://accounts.google.com/o/oauth2/v2/auth?mock=1");

vi.mock("googleapis", () => {
  class OAuth2 {
    credentials: Record<string, unknown> = {};
    setCredentials = setCredentials;
    refreshAccessToken = refreshAccessToken;
    revokeToken = revokeToken;
    generateAuthUrl = generateAuthUrl;
    on = vi.fn();
  }
  return { google: { auth: { OAuth2 }, oauth2: vi.fn() } };
});

// ── prisma mock ──────────────────────────────────────────────────────────────
vi.mock("@/lib/prisma", () => ({
  prisma: {
    orgSettings: {
      findUnique: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
  },
}));

import { prisma } from "@/lib/prisma";
import { encrypt, decrypt } from "@/lib/crypto";
import { GoogleNotConfiguredError, GoogleNotConnectedError, getAuthorizedClient, invalidateClientCache } from "@/lib/google/auth";

function row(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "singleton",
    googleRefreshToken: encrypt("refresh-1"),
    googleAccessToken: encrypt("access-1"),
    googleTokenExpiresAt: new Date(Date.now() + 3600_000),
    googleConnectedEmail: "admin@example.com",
    googleScopes: "[]",
    googleConnectedAt: new Date(),
    ...overrides,
  };
}

describe("getAuthorizedClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateClientCache();
    process.env.GOOGLE_CLIENT_ID = "client-id";
    process.env.GOOGLE_CLIENT_SECRET = "client-secret";
    vi.mocked(prisma.orgSettings.update).mockResolvedValue({} as never);
  });

  afterEach(() => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });

  it("throws GoogleNotConfiguredError when the client env vars are missing", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    await expect(getAuthorizedClient()).rejects.toBeInstanceOf(GoogleNotConfiguredError);
    expect(prisma.orgSettings.findUnique).not.toHaveBeenCalled();
  });

  it("throws NOT_CONNECTED when there is no row or no refresh token", async () => {
    vi.mocked(prisma.orgSettings.findUnique).mockResolvedValueOnce(null as never);
    await expect(getAuthorizedClient()).rejects.toMatchObject({ reason: "NOT_CONNECTED" });

    vi.mocked(prisma.orgSettings.findUnique).mockResolvedValueOnce(row({ googleRefreshToken: null }) as never);
    const err = await getAuthorizedClient().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GoogleNotConnectedError);
    expect((err as GoogleNotConnectedError).reason).toBe("NOT_CONNECTED");
    expect(refreshAccessToken).not.toHaveBeenCalled();
  });

  it("does not refresh when the access token is valid for more than 60 s", async () => {
    vi.mocked(prisma.orgSettings.findUnique).mockResolvedValueOnce(row() as never);
    const client = await getAuthorizedClient();
    expect(client).toBeDefined();
    expect(setCredentials).toHaveBeenCalledWith(
      expect.objectContaining({ refresh_token: "refresh-1", access_token: "access-1" })
    );
    expect(refreshAccessToken).not.toHaveBeenCalled();
    expect(prisma.orgSettings.update).not.toHaveBeenCalled();
  });

  it("refreshes when expiring within 60 s and persists the rotated token encrypted", async () => {
    const newExpiry = Date.now() + 3600_000;
    vi.mocked(prisma.orgSettings.findUnique).mockResolvedValueOnce(
      row({ googleTokenExpiresAt: new Date(Date.now() + 30_000) }) as never
    );
    refreshAccessToken.mockResolvedValueOnce({ credentials: { access_token: "access-2", expiry_date: newExpiry } });

    await getAuthorizedClient();

    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(prisma.orgSettings.update).toHaveBeenCalledTimes(1);
    const call = vi.mocked(prisma.orgSettings.update).mock.calls[0][0];
    const data = call.data as { googleAccessToken: string; googleTokenExpiresAt: Date; googleRefreshToken?: string };
    expect(data.googleAccessToken).not.toBe("access-2");
    expect(data.googleAccessToken.startsWith("v1:")).toBe(true);
    expect(decrypt(data.googleAccessToken)).toBe("access-2");
    expect(data.googleTokenExpiresAt.getTime()).toBe(newExpiry);
    expect(data.googleRefreshToken).toBeUndefined();
  });

  it("refreshes when googleTokenExpiresAt is null", async () => {
    vi.mocked(prisma.orgSettings.findUnique).mockResolvedValueOnce(
      row({ googleTokenExpiresAt: null, googleAccessToken: null }) as never
    );
    refreshAccessToken.mockResolvedValueOnce({ credentials: { access_token: "access-3", expiry_date: Date.now() + 1000 } });
    await getAuthorizedClient();
    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
  });

  it("clears the connection and throws TOKEN_REVOKED on invalid_grant", async () => {
    vi.mocked(prisma.orgSettings.findUnique).mockResolvedValueOnce(
      row({ googleTokenExpiresAt: new Date(Date.now() - 1000) }) as never
    );
    refreshAccessToken.mockRejectedValueOnce(
      Object.assign(new Error("invalid_grant"), {
        response: { status: 400, data: { error: "invalid_grant", error_description: "Token has been revoked." } },
      })
    );

    const err = await getAuthorizedClient().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GoogleNotConnectedError);
    expect((err as GoogleNotConnectedError).reason).toBe("TOKEN_REVOKED");

    expect(prisma.orgSettings.update).toHaveBeenCalledWith({
      where: { id: "singleton" },
      data: {
        googleRefreshToken: null,
        googleAccessToken: null,
        googleTokenExpiresAt: null,
        googleConnectedEmail: null,
        googleScopes: "[]",
        googleConnectedAt: null,
      },
    });
  });

  it("throws SECRET_ROTATED when the stored tokens no longer decrypt", async () => {
    vi.mocked(prisma.orgSettings.findUnique).mockResolvedValueOnce(
      row({ googleRefreshToken: "v1:AAAAAAAAAAAAAAAA:AAAA:AAAAAAAAAAAAAAAAAAAAAA" }) as never
    );
    const err = await getAuthorizedClient().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GoogleNotConnectedError);
    expect((err as GoogleNotConnectedError).reason).toBe("SECRET_ROTATED");
    expect(prisma.orgSettings.update).not.toHaveBeenCalled();
  });
});
