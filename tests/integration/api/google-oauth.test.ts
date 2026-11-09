import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { SessionData } from "@/lib/session";

type MockSession = SessionData & { save: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> };

const session: MockSession = { isAdmin: true, save: vi.fn(), destroy: vi.fn() };

vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn(async () => session),
  getSession: vi.fn(async () => session),
}));

const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/userinfo.email",
];

beforeEach(async () => {
  const { prisma } = await import("@/lib/prisma");
  await prisma.orgSettings.deleteMany();
  const { invalidateClientCache } = await import("@/lib/google/auth");
  invalidateClientCache();
  session.googleOauthState = undefined;
  session.save.mockClear();
});

// tests/setup.ts guarantees these are unset at the start of every test file;
// restore that baseline rather than a captured "real" value, which could
// otherwise leak a developer's actual .env credentials into later test files
// sharing this process (vitest pool.forks.singleFork).
afterEach(() => {
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
});

function setConfigured(on: boolean) {
  if (on) {
    process.env.GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
    process.env.GOOGLE_CLIENT_SECRET = "test-client-secret";
  } else {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  }
}

describe("GET /api/google/oauth/start", () => {
  it("returns 400 GOOGLE_NOT_CONFIGURED when the client env vars are absent", async () => {
    setConfigured(false);
    const { GET } = await import("@/app/api/google/oauth/start/route");
    const res = await GET(new NextRequest("http://localhost:3100/api/google/oauth/start"));
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe("GOOGLE_NOT_CONFIGURED");
    expect(session.googleOauthState).toBeUndefined();
  });

  it("302s to Google with all four scopes, offline access, consent and a session state", async () => {
    setConfigured(true);
    const { GET } = await import("@/app/api/google/oauth/start/route");
    const res = await GET(new NextRequest("http://localhost:3100/api/google/oauth/start"));
    expect(res.status).toBe(302);

    const location = res.headers.get("location");
    expect(location).toBeTruthy();
    const url = new URL(location as string);
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("client_id")).toBe("test-client-id.apps.googleusercontent.com");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3100/api/google/oauth/callback");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("include_granted_scopes")).toBe("true");
    const scopes = (url.searchParams.get("scope") ?? "").split(" ");
    for (const s of GOOGLE_SCOPES) expect(scopes).toContain(s);

    expect(session.googleOauthState).toBeDefined();
    expect(session.googleOauthState?.value).toHaveLength(64);
    expect(url.searchParams.get("state")).toBe(session.googleOauthState?.value);
    expect(session.googleOauthState?.expiresAt).toBeGreaterThan(Date.now() + 9 * 60_000);
    expect(session.save).toHaveBeenCalled();
  });
});

describe("GET /api/google/oauth/callback", () => {
  it("redirects with reason=OAUTH_STATE_MISMATCH on a bad state and clears the nonce", async () => {
    setConfigured(true);
    session.googleOauthState = { value: "expected-state", expiresAt: Date.now() + 60_000 };
    const { GET } = await import("@/app/api/google/oauth/callback/route");
    const res = await GET(
      new NextRequest("http://localhost:3100/api/google/oauth/callback?code=abc&state=wrong-state")
    );
    expect(res.status).toBe(302);
    const url = new URL(res.headers.get("location") as string);
    expect(url.pathname).toBe("/settings");
    expect(url.searchParams.get("google")).toBe("error");
    expect(url.searchParams.get("reason")).toBe("OAUTH_STATE_MISMATCH");
    expect(session.googleOauthState).toBeUndefined();

    const { prisma } = await import("@/lib/prisma");
    expect(await prisma.orgSettings.count()).toBe(0);
  });

  it("redirects with reason=OAUTH_STATE_MISMATCH when the nonce has expired", async () => {
    setConfigured(true);
    session.googleOauthState = { value: "s", expiresAt: Date.now() - 1 };
    const { GET } = await import("@/app/api/google/oauth/callback/route");
    const res = await GET(new NextRequest("http://localhost:3100/api/google/oauth/callback?code=abc&state=s"));
    expect(new URL(res.headers.get("location") as string).searchParams.get("reason")).toBe("OAUTH_STATE_MISMATCH");
  });

  it("maps Google's access_denied to reason=ACCESS_DENIED when the state is valid", async () => {
    setConfigured(true);
    session.googleOauthState = { value: "s", expiresAt: Date.now() + 60_000 };
    const { GET } = await import("@/app/api/google/oauth/callback/route");
    const res = await GET(
      new NextRequest("http://localhost:3100/api/google/oauth/callback?error=access_denied&state=s")
    );
    expect(res.status).toBe(302);
    expect(new URL(res.headers.get("location") as string).searchParams.get("reason")).toBe("ACCESS_DENIED");
  });
});

describe("GET /api/google/status", () => {
  it("returns the full shape with connected:false when nothing is connected", async () => {
    setConfigured(true);
    const { GET } = await import("@/app/api/google/status/route");
    const res = await GET(new NextRequest("http://localhost:3100/api/google/status"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data).toEqual({
      configured: true,
      connected: false,
      email: null,
      scopes: [],
      expiresAt: null,
      hiringRootFolderId: null,
      rootFolderReachable: false,
      rootFolderName: null,
      error: null,
    });
  });

  it("reports configured:false with an error message when env vars are absent", async () => {
    setConfigured(false);
    const { GET } = await import("@/app/api/google/status/route");
    const json = await (await GET(new NextRequest("http://localhost:3100/api/google/status"))).json();
    expect(json.data.configured).toBe(false);
    expect(json.data.connected).toBe(false);
    expect(typeof json.data.error).toBe("string");
  });
});

describe("GET /api/google/root-folders", () => {
  it("returns 400 DRIVE_FOLDER_NOT_LINKED when no Hiring root is set", async () => {
    setConfigured(true);
    const { GET } = await import("@/app/api/google/root-folders/route");
    const res = await GET(new NextRequest("http://localhost:3100/api/google/root-folders"));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("DRIVE_FOLDER_NOT_LINKED");
  });

  it("returns 409 GOOGLE_NOT_CONNECTED when a root is set but Google is not connected", async () => {
    setConfigured(true);
    const { prisma } = await import("@/lib/prisma");
    await prisma.orgSettings.create({ data: { id: "singleton", hiringRootFolderId: "1RootFolderIdAbCdEfGhIjKlMnOp" } });
    const { GET } = await import("@/app/api/google/root-folders/route");
    const res = await GET(new NextRequest("http://localhost:3100/api/google/root-folders"));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe("GOOGLE_NOT_CONNECTED");
    expect(json.error.details).toEqual({ reason: "NOT_CONNECTED" });
  });
});

describe("POST /api/google/disconnect", () => {
  it("clears the six Google fields and returns ok", async () => {
    setConfigured(false); // no revoke call possible without client creds
    const { prisma } = await import("@/lib/prisma");
    const { encrypt } = await import("@/lib/crypto");
    await prisma.orgSettings.create({
      data: {
        id: "singleton",
        googleRefreshToken: encrypt("r"),
        googleAccessToken: encrypt("a"),
        googleTokenExpiresAt: new Date(),
        googleConnectedEmail: "x@example.com",
        googleScopes: JSON.stringify(GOOGLE_SCOPES),
        googleConnectedAt: new Date(),
      },
    });
    const { POST } = await import("@/app/api/google/disconnect/route");
    const res = await POST(new NextRequest("http://localhost:3100/api/google/disconnect", { method: "POST" }));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ ok: true });
    const row = await prisma.orgSettings.findUniqueOrThrow({ where: { id: "singleton" } });
    expect(row.googleRefreshToken).toBeNull();
    expect(row.googleAccessToken).toBeNull();
    expect(row.googleTokenExpiresAt).toBeNull();
    expect(row.googleConnectedEmail).toBeNull();
    expect(row.googleScopes).toBe("[]");
    expect(row.googleConnectedAt).toBeNull();
  });
});

describe("settings ↔ google", () => {
  it("GET /api/settings includes the google block and hiringRootFolderId, never tokens", async () => {
    setConfigured(true);
    const { prisma } = await import("@/lib/prisma");
    const { encrypt } = await import("@/lib/crypto");
    const connectedAt = new Date("2026-09-01T10:00:00.000Z");
    await prisma.orgSettings.create({
      data: {
        id: "singleton",
        hiringRootFolderId: "1RootFolderIdAbCdEfGhIjKlMnOp",
        googleRefreshToken: encrypt("r"),
        googleAccessToken: encrypt("a"),
        googleTokenExpiresAt: new Date("2026-09-01T11:00:00.000Z"),
        googleConnectedEmail: "admin@example.com",
        googleScopes: JSON.stringify(GOOGLE_SCOPES),
        googleConnectedAt: connectedAt,
      },
    });
    const { GET } = await import("@/app/api/settings/route");
    const json = await (await GET(new NextRequest("http://localhost:3100/api/settings"))).json();
    expect(json.data.hiringRootFolderId).toBe("1RootFolderIdAbCdEfGhIjKlMnOp");
    expect(json.data.google).toEqual({
      configured: true,
      connected: true,
      email: "admin@example.com",
      scopes: GOOGLE_SCOPES,
      expiresAt: "2026-09-01T11:00:00.000Z",
      connectedAt: connectedAt.toISOString(),
    });
    expect(json.data).not.toHaveProperty("googleRefreshToken");
    expect(json.data).not.toHaveProperty("googleAccessToken");
    expect(JSON.stringify(json)).not.toContain("v1:");
  });

  it("GET /api/settings with no row still returns the google block (not connected)", async () => {
    setConfigured(false);
    const { GET } = await import("@/app/api/settings/route");
    const json = await (await GET(new NextRequest("http://localhost:3100/api/settings"))).json();
    expect(json.data.google).toEqual({
      configured: false,
      connected: false,
      email: null,
      scopes: [],
      expiresAt: null,
      connectedAt: null,
    });
  });

  it("PUT /api/settings rejects google* fields with 422", async () => {
    const { PUT } = await import("@/app/api/settings/route");
    const res = await PUT(
      new NextRequest("http://localhost:3100/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Org", googleRefreshToken: "v1:x:y:z" }),
      })
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(json.error.details).toEqual({ fields: ["googleRefreshToken"] });
    const { prisma } = await import("@/lib/prisma");
    expect(await prisma.orgSettings.count()).toBe(0);
  });

  it("PUT /api/settings accepts a Drive folder URL for hiringRootFolderId", async () => {
    const { PUT } = await import("@/app/api/settings/route");
    const res = await PUT(
      new NextRequest("http://localhost:3100/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hiringRootFolderId: "https://drive.google.com/drive/folders/1RootFolderIdAbCdEfGhIjKlMnOp?usp=sharing",
        }),
      })
    );
    expect(res.status).toBe(200);
    expect((await res.json()).data.hiringRootFolderId).toBe("1RootFolderIdAbCdEfGhIjKlMnOp");
  });
});
