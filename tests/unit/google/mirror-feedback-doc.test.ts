import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ── mocks ────────────────────────────────────────────────────────────────────
vi.mock("@/lib/prisma", () => ({
  prisma: {
    application: { findUnique: vi.fn(), update: vi.fn() },
    orgSettings: { findUnique: vi.fn() },
  },
}));

vi.mock("@/lib/google/auth", () => ({
  isConnected: vi.fn(),
}));

vi.mock("@/lib/google/docs", () => ({
  createDoc: vi.fn(),
  replaceDocBody: vi.fn(),
  getDocModifiedTime: vi.fn(),
}));

vi.mock("@/lib/google/drive", () => ({
  MIME_DOC: "application/vnd.google-apps.document",
  findChildByName: vi.fn(),
  webViewLinkFor: (id: string) => `https://docs.google.com/document/d/${id}/edit`,
}));

import { prisma } from "@/lib/prisma";
import { isConnected } from "@/lib/google/auth";
import { createDoc, replaceDocBody, getDocModifiedTime } from "@/lib/google/docs";
import { findChildByName } from "@/lib/google/drive";
import { mirrorFeedbackDoc, queueFeedbackDocMirror } from "@/lib/google/mirror-feedback-doc";
import { ATS_FEEDBACK_MARKER } from "@/lib/ai/parse-feedback-doc";

const MODIFIED = new Date("2026-09-11T04:06:00.000Z");

function application(overrides: Record<string, unknown> = {}) {
  return {
    id: "app-1",
    interviewAt: new Date("2026-09-10T10:00:00.000Z"),
    hiringDecision: "PENDING",
    hiringDecisionNotes: null,
    feedbackDocId: null,
    candidate: { firstName: "Alice", lastName: "Smith" },
    job: { title: "AI Engineer", feedbacksFolderId: "folder-fb" },
    feedbacks: [
      {
        interviewerName: "Sai",
        rating: 3,
        criteriaScores: JSON.stringify({ communication: 7 }),
        notes: "Solid.",
        submittedAt: new Date("2026-09-10T11:00:00.000Z"),
      },
    ],
    ...overrides,
  };
}

describe("mirrorFeedbackDoc", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(isConnected).mockResolvedValue(true);
    vi.mocked(prisma.orgSettings.findUnique).mockResolvedValue({ timezone: "Asia/Kolkata" } as never);
    vi.mocked(prisma.application.update).mockResolvedValue({} as never);
    vi.mocked(getDocModifiedTime).mockResolvedValue(MODIFIED);
    vi.mocked(findChildByName).mockResolvedValue(null);
    vi.mocked(createDoc).mockResolvedValue({ id: "doc-new", webViewLink: "https://docs.google.com/document/d/doc-new/edit" });
  });

  it("returns null and writes nothing when the application does not exist", async () => {
    vi.mocked(prisma.application.findUnique).mockResolvedValue(null as never);
    expect(await mirrorFeedbackDoc("nope")).toBeNull();
    expect(createDoc).not.toHaveBeenCalled();
    expect(replaceDocBody).not.toHaveBeenCalled();
  });

  it("skips (null) when the job has no feedbacksFolderId", async () => {
    vi.mocked(prisma.application.findUnique).mockResolvedValue(
      application({ job: { title: "AI Engineer", feedbacksFolderId: null } }) as never
    );
    expect(await mirrorFeedbackDoc("app-1")).toBeNull();
    expect(isConnected).not.toHaveBeenCalled();
    expect(createDoc).not.toHaveBeenCalled();
    expect(prisma.application.update).not.toHaveBeenCalled();
  });

  it("skips (null) when Google is not connected", async () => {
    vi.mocked(prisma.application.findUnique).mockResolvedValue(application() as never);
    vi.mocked(isConnected).mockResolvedValue(false);
    expect(await mirrorFeedbackDoc("app-1")).toBeNull();
    expect(findChildByName).not.toHaveBeenCalled();
    expect(createDoc).not.toHaveBeenCalled();
    expect(prisma.application.update).not.toHaveBeenCalled();
  });

  it("replaces the body when feedbackDocId is already stored (no Drive lookup)", async () => {
    vi.mocked(prisma.application.findUnique).mockResolvedValue(application({ feedbackDocId: "doc-existing" }) as never);
    const result = await mirrorFeedbackDoc("app-1");

    expect(findChildByName).not.toHaveBeenCalled();
    expect(createDoc).not.toHaveBeenCalled();
    expect(replaceDocBody).toHaveBeenCalledTimes(1);
    const [docId, body] = vi.mocked(replaceDocBody).mock.calls[0]!;
    expect(docId).toBe("doc-existing");
    expect(body.startsWith("Alice Smith — Feedback\nRole: AI Engineer\n")).toBe(true);
    expect(body).toContain("## Sai\nRating: 3/4 — Recommend\nCommunication: 7/10\nNotes:\nSolid.\n");
    expect(body.split("\n").at(-1)).toMatch(new RegExp(`^${ATS_FEEDBACK_MARKER} on `));

    expect(getDocModifiedTime).toHaveBeenCalledWith("doc-existing");
    expect(prisma.application.update).toHaveBeenCalledWith({
      where: { id: "app-1" },
      data: {
        feedbackDocId: "doc-existing",
        feedbackDocSyncedAt: expect.any(Date),
        feedbackDocParsedModifiedTime: MODIFIED,
      },
    });
    expect(result).toEqual({
      docId: "doc-existing",
      webViewLink: "https://docs.google.com/document/d/doc-existing/edit",
      feedbackDocSyncedAt: expect.any(Date),
    });
  });

  it("finds an existing '<Name> - Feedback' doc by title, replaces it and stores the id", async () => {
    vi.mocked(prisma.application.findUnique).mockResolvedValue(application() as never);
    vi.mocked(findChildByName).mockResolvedValue({
      id: "doc-found",
      name: "Alice Smith - Feedback",
      mimeType: "application/vnd.google-apps.document",
      modifiedTime: null,
      webViewLink: "https://docs.google.com/document/d/doc-found/edit?found=1",
      size: null,
    });
    const result = await mirrorFeedbackDoc("app-1");

    expect(findChildByName).toHaveBeenCalledWith("folder-fb", "Alice Smith - Feedback", "application/vnd.google-apps.document");
    expect(createDoc).not.toHaveBeenCalled();
    expect(replaceDocBody).toHaveBeenCalledWith("doc-found", expect.stringContaining("Alice Smith — Feedback"));
    expect(prisma.application.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ feedbackDocId: "doc-found", feedbackDocParsedModifiedTime: MODIFIED }) })
    );
    expect(result?.docId).toBe("doc-found");
    expect(result?.webViewLink).toBe("https://docs.google.com/document/d/doc-found/edit?found=1");
  });

  it("creates the doc when neither an id nor a same-titled doc exists", async () => {
    vi.mocked(prisma.application.findUnique).mockResolvedValue(application() as never);
    vi.mocked(getDocModifiedTime).mockResolvedValue(null);
    const result = await mirrorFeedbackDoc("app-1");

    expect(replaceDocBody).not.toHaveBeenCalled();
    expect(createDoc).toHaveBeenCalledTimes(1);
    const [folder, title, body] = vi.mocked(createDoc).mock.calls[0]!;
    expect(folder).toBe("folder-fb");
    expect(title).toBe("Alice Smith - Feedback");
    expect(body).toContain("## Hiring Decision\nPENDING — -\n");
    expect(prisma.application.update).toHaveBeenCalledWith({
      where: { id: "app-1" },
      data: { feedbackDocId: "doc-new", feedbackDocSyncedAt: expect.any(Date), feedbackDocParsedModifiedTime: null },
    });
    expect(result).toEqual({
      docId: "doc-new",
      webViewLink: "https://docs.google.com/document/d/doc-new/edit",
      feedbackDocSyncedAt: expect.any(Date),
    });
  });

  it("propagates Google failures (the caller maps them)", async () => {
    vi.mocked(prisma.application.findUnique).mockResolvedValue(application() as never);
    vi.mocked(createDoc).mockRejectedValue(new Error("quota"));
    await expect(mirrorFeedbackDoc("app-1")).rejects.toThrow("quota");
    expect(prisma.application.update).not.toHaveBeenCalled();
  });
});

describe("queueFeedbackDocMirror", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    vi.clearAllMocks();
  });

  it("returns false and touches nothing when Google is not configured", () => {
    delete process.env.GOOGLE_CLIENT_ID;
    expect(queueFeedbackDocMirror("app-1")).toBe(false);
    expect(prisma.application.findUnique).not.toHaveBeenCalled();
  });

  it("returns true and runs the mirror in the background when configured; failures are swallowed", async () => {
    process.env.GOOGLE_CLIENT_ID = "id";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    vi.mocked(prisma.application.findUnique).mockRejectedValue(new Error("db down"));

    expect(queueFeedbackDocMirror("app-1")).toBe(true);
    // Let the rejected promise settle — must not become an unhandled rejection.
    await new Promise((r) => setTimeout(r, 0));
    expect(prisma.application.findUnique).toHaveBeenCalledTimes(1);
  });
});
