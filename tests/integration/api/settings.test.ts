import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/session", () => ({
  requireAdmin: vi.fn().mockResolvedValue({ isAdmin: true }),
  getSession: vi.fn().mockResolvedValue({ isAdmin: true }),
}));

beforeEach(async () => {
  const { prisma } = await import("@/lib/prisma");
  await prisma.orgSettings.deleteMany();
});

describe("GET /api/settings", () => {
  it("returns defaults when no settings exist", async () => {
    const { GET } = await import("@/app/api/settings/route");
    const req = new NextRequest("http://localhost/api/settings");
    const res = await GET(req);

    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.data.name).toBe("smallTech");
    expect(json.data.smtpPass).toBeNull();
  });

  it("redacts smtpPass when a password is saved", async () => {
    const { prisma } = await import("@/lib/prisma");
    await prisma.orgSettings.upsert({
      where: { id: "singleton" },
      create: { id: "singleton", name: "Test Org", smtpPass: "secret123" },
      update: { name: "Test Org", smtpPass: "secret123" },
    });

    const { GET } = await import("@/app/api/settings/route");
    const req = new NextRequest("http://localhost/api/settings");
    const res = await GET(req);

    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.data.smtpPass).toBe("••••");
    expect(json.data.name).toBe("Test Org");
  });
});

describe("PUT /api/settings", () => {
  it("saves settings", async () => {
    const { PUT } = await import("@/app/api/settings/route");
    const body = {
      name: "My Org",
      smtpHost: "smtp.gmail.com",
      smtpPort: 587,
      smtpUser: "admin@example.com",
      smtpPass: "newsecret",
      smtpFromName: "HR Team",
      smtpFromEmail: "hr@example.com",
      calendlyUrl: "https://calendly.com/org",
    };
    const req = new NextRequest("http://localhost/api/settings", {
      method: "PUT",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    });

    const res = await PUT(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.data.name).toBe("My Org");
    expect(json.data.smtpPass).toBe("••••");

    const { prisma } = await import("@/lib/prisma");
    const row = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
    expect(row?.smtpPass).toBe("newsecret");
  });

  it("does not overwrite smtpPass when empty string sent", async () => {
    const { PUT } = await import("@/app/api/settings/route");

    const firstReq = new NextRequest("http://localhost/api/settings", {
      method: "PUT",
      body: JSON.stringify({ name: "Org", smtpPass: "original" }),
      headers: { "Content-Type": "application/json" },
    });
    await PUT(firstReq);

    const secondReq = new NextRequest("http://localhost/api/settings", {
      method: "PUT",
      body: JSON.stringify({ name: "Updated Org", smtpPass: "" }),
      headers: { "Content-Type": "application/json" },
    });
    const res = await PUT(secondReq);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.data.name).toBe("Updated Org");

    const { prisma } = await import("@/lib/prisma");
    const row = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
    expect(row?.smtpPass).toBe("original");
  });

  it("does not overwrite smtpPass when smtpPass key is absent", async () => {
    const { PUT } = await import("@/app/api/settings/route");

    const firstReq = new NextRequest("http://localhost/api/settings", {
      method: "PUT",
      body: JSON.stringify({ name: "Org", smtpPass: "original" }),
      headers: { "Content-Type": "application/json" },
    });
    await PUT(firstReq);

    const secondReq = new NextRequest("http://localhost/api/settings", {
      method: "PUT",
      body: JSON.stringify({ name: "Another Update" }),
      headers: { "Content-Type": "application/json" },
    });
    const res = await PUT(secondReq);
    expect(res.status).toBe(200);

    const { prisma } = await import("@/lib/prisma");
    const row = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
    expect(row?.smtpPass).toBe("original");
  });

  it("returns 422 on invalid body", async () => {
    const { PUT } = await import("@/app/api/settings/route");
    const req = new NextRequest("http://localhost/api/settings", {
      method: "PUT",
      body: JSON.stringify({ smtpPort: "not-a-number" }),
      headers: { "Content-Type": "application/json" },
    });

    const res = await PUT(req);
    expect(res.status).toBe(422);
  });
});

describe("Phase 4 settings fields", () => {
  const put = async (body: unknown) => {
    const { PUT } = await import("@/app/api/settings/route");
    return PUT(
      new NextRequest("http://localhost/api/settings", {
        method: "PUT",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
      })
    );
  };

  it("returns Phase 4 defaults when no row exists", async () => {
    const { GET } = await import("@/app/api/settings/route");
    const res = await GET(new NextRequest("http://localhost/api/settings"));
    const json = await res.json();
    expect(json.data.name).toBe("smallTech");
    expect(json.data.autoSendScreeningOnCreate).toBe(false);
    expect(json.data.timezone).toBe("Asia/Kolkata");
    expect(json.data.hiringRootFolderId).toBeNull();
  });

  it("round-trips autoSendScreeningOnCreate", async () => {
    const on = await put({ autoSendScreeningOnCreate: true });
    expect(on.status).toBe(200);
    expect((await on.json()).data.autoSendScreeningOnCreate).toBe(true);

    const { GET } = await import("@/app/api/settings/route");
    const got = await (await GET(new NextRequest("http://localhost/api/settings"))).json();
    expect(got.data.autoSendScreeningOnCreate).toBe(true);

    const off = await put({ autoSendScreeningOnCreate: false });
    expect((await off.json()).data.autoSendScreeningOnCreate).toBe(false);

    const bad = await put({ autoSendScreeningOnCreate: "yes" });
    expect(bad.status).toBe(422);
  });

  it("rejects an invalid timezone with 422", async () => {
    const res = await put({ timezone: "Not/AZone" });
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error.code).toBe("VALIDATION_ERROR");

    const { prisma } = await import("@/lib/prisma");
    expect(await prisma.orgSettings.findUnique({ where: { id: "singleton" } })).toBeNull();
  });

  it("persists a valid IANA timezone", async () => {
    const res = await put({ timezone: "Europe/London" });
    expect(res.status).toBe(200);
    expect((await res.json()).data.timezone).toBe("Europe/London");

    const { prisma } = await import("@/lib/prisma");
    const row = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
    expect(row?.timezone).toBe("Europe/London");
  });

  it("accepts a Drive URL for hiringRootFolderId and stores the bare ID", async () => {
    const res = await put({
      hiringRootFolderId:
        "https://drive.google.com/drive/folders/1c_lZaHfevBdFPsLjtoHD1UpgmMWZr_-H?usp=sharing",
    });
    expect(res.status).toBe(200);
    expect((await res.json()).data.hiringRootFolderId).toBe("1c_lZaHfevBdFPsLjtoHD1UpgmMWZr_-H");

    const { prisma } = await import("@/lib/prisma");
    const row = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
    expect(row?.hiringRootFolderId).toBe("1c_lZaHfevBdFPsLjtoHD1UpgmMWZr_-H");

    const cleared = await put({ hiringRootFolderId: null });
    expect((await cleared.json()).data.hiringRootFolderId).toBeNull();

    const bad = await put({ hiringRootFolderId: "short" });
    expect(bad.status).toBe(422);
  });
});
