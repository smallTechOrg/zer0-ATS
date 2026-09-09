import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: { job: { findUnique: vi.fn(), update: vi.fn() } },
}));
vi.mock("@/lib/google/drive", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/google/drive")>();
  return {
    ...actual,
    getFile: vi.fn(),
    listChildren: vi.fn(),
    createFolder: vi.fn(),
  };
});
vi.mock("@/lib/google/sheets", () => ({
  getSpreadsheetMeta: vi.fn(),
  readHeaderRows: vi.fn(),
}));

import { prisma } from "@/lib/prisma";
import { getFile, listChildren, createFolder, MIME_FOLDER, MIME_SHEET, MIME_DOC, type DriveFile } from "@/lib/google/drive";
import { getSpreadsheetMeta, readHeaderRows } from "@/lib/google/sheets";
import { linkJobFolder, LinkValidationError } from "@/lib/google/link-job-folder";

function file(id: string, name: string, mimeType: string): DriveFile {
  return { id, name, mimeType, modifiedTime: null, webViewLink: null, size: null };
}

function jobRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-1",
    title: "AI Engineer",
    driveFolderId: null,
    resumesFolderId: null,
    submissionsFolderId: null,
    feedbacksFolderId: null,
    jdDocId: null,
    trackerSheetId: null,
    masterTabName: null,
    statusTabName: null,
    responsesTabName: null,
    ...overrides,
  };
}

const ROLE_FOLDER = file("folder-1", "AI Engineer", MIME_FOLDER);

const FULL_CHILDREN: DriveFile[] = [
  file("res-1", "candidate resumes", MIME_FOLDER),
  file("sub-1", "Candidate Submissions", MIME_FOLDER),
  file("fb-1", "Candidate Feedbacks", MIME_FOLDER),
  file("doc-1", "JD - AI Engineer", MIME_DOC),
  file("doc-2", "Interview questions", MIME_DOC),
  file("sheet-1", "AI Engineer Tracker", MIME_SHEET),
];

const META = {
  title: "AI Engineer Tracker",
  tabs: [
    { title: "Form Responses 1", sheetId: 1, index: 0, rowCount: 100, columnCount: 10 },
    { title: "Candidates", sheetId: 2, index: 1, rowCount: 50, columnCount: 30 },
    { title: "Status", sheetId: 3, index: 2, rowCount: 50, columnCount: 10 },
  ],
};
const HEADERS = {
  "Form Responses 1": ["Timestamp", "Email Address", "Q1"],
  Candidates: ["Date", "Candidate Name", "Email Address", "Recruiter Notes"],
  Status: ["Candidate Name", "Email Address", "Status", "Screening Form Filled"],
};

describe("linkJobFolder", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(prisma.job.findUnique).mockResolvedValue(jobRow() as never);
    vi.mocked(prisma.job.update).mockImplementation(
      ((args: { data: object }) => Promise.resolve({ ...jobRow(), ...args.data })) as never
    );
    vi.mocked(getFile).mockResolvedValue(ROLE_FOLDER);
    vi.mocked(listChildren).mockResolvedValue(FULL_CHILDREN);
    vi.mocked(createFolder).mockImplementation(async (_parent, name) => file(`new-${name}`, name, MIME_FOLDER));
    vi.mocked(getSpreadsheetMeta).mockResolvedValue(META);
    vi.mocked(readHeaderRows).mockResolvedValue(HEADERS);
  });

  it("rejects a non-folder with LinkValidationError and touches nothing", async () => {
    vi.mocked(getFile).mockResolvedValue(file("x", "Some Doc", MIME_DOC));
    await expect(linkJobFolder("job-1", "x")).rejects.toBeInstanceOf(LinkValidationError);
    expect(prisma.job.update).not.toHaveBeenCalled();
    expect(createFolder).not.toHaveBeenCalled();
  });

  it("throws when the job does not exist", async () => {
    vi.mocked(prisma.job.findUnique).mockResolvedValue(null as never);
    await expect(linkJobFolder("nope", "folder-1")).rejects.toThrow(/not found/);
  });

  it("finds existing subfolders case-insensitively, detects JD + sheet + tabs, and persists", async () => {
    const result = await linkJobFolder("job-1", "folder-1");

    expect(result.driveFolderId).toBe("folder-1");
    expect(result.folderName).toBe("AI Engineer");
    expect(result.resumes).toEqual({ id: "res-1", created: false });
    expect(result.submissions).toEqual({ id: "sub-1", created: false });
    expect(result.feedbacks).toEqual({ id: "fb-1", created: false });
    expect(result.jdDocId).toBe("doc-1");
    expect(result.trackerSheetId).toBe("sheet-1");
    expect(result.tabs).toEqual({
      available: ["Form Responses 1", "Candidates", "Status"],
      responsesTabName: "Form Responses 1",
      masterTabName: "Candidates",
      statusTabName: "Status",
      detectedBy: { master: "header", status: "header" },
    });
    expect(result.syncReady).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(createFolder).not.toHaveBeenCalled();
    expect(getSpreadsheetMeta).toHaveBeenCalledWith("sheet-1");
    expect(readHeaderRows).toHaveBeenCalledWith("sheet-1", ["Form Responses 1", "Candidates", "Status"]);

    expect(prisma.job.update).toHaveBeenCalledTimes(1);
    const data = vi.mocked(prisma.job.update).mock.calls[0][0].data;
    expect(data).toMatchObject({
      driveFolderId: "folder-1",
      resumesFolderId: "res-1",
      submissionsFolderId: "sub-1",
      feedbacksFolderId: "fb-1",
      jdDocId: "doc-1",
      trackerSheetId: "sheet-1",
      responsesTabName: "Form Responses 1",
      masterTabName: "Candidates",
      statusTabName: "Status",
    });
  });

  it("creates missing subfolders when createMissing is true (default)", async () => {
    vi.mocked(listChildren).mockResolvedValue([file("res-1", "Candidate Resumes", MIME_FOLDER)]);
    const result = await linkJobFolder("job-1", "folder-1");
    expect(result.resumes).toEqual({ id: "res-1", created: false });
    expect(result.submissions).toEqual({ id: "new-Candidate Submissions", created: true });
    expect(result.feedbacks).toEqual({ id: "new-Candidate Feedbacks", created: true });
    expect(createFolder).toHaveBeenCalledTimes(2);
    expect(createFolder).toHaveBeenCalledWith("folder-1", "Candidate Submissions");
    expect(createFolder).toHaveBeenCalledWith("folder-1", "Candidate Feedbacks");
    expect(result.jdDocId).toBeNull();
    expect(result.trackerSheetId).toBeNull();
    expect(result.tabs.available).toEqual([]);
    expect(result.syncReady).toBe(false);
    expect(result.warnings.some((w) => /spreadsheet/i.test(w))).toBe(true);
    expect(result.warnings.some((w) => /JD/.test(w))).toBe(true);
    expect(getSpreadsheetMeta).not.toHaveBeenCalled();
  });

  it("reports missing subfolders as null + warning when createMissing is false", async () => {
    vi.mocked(listChildren).mockResolvedValue([file("sheet-1", "Tracker", MIME_SHEET)]);
    const result = await linkJobFolder("job-1", "folder-1", { createMissing: false });
    expect(createFolder).not.toHaveBeenCalled();
    expect(result.resumes).toBeNull();
    expect(result.submissions).toBeNull();
    expect(result.feedbacks).toBeNull();
    expect(result.warnings.filter((w) => /missing subfolder/i.test(w))).toHaveLength(3);
    expect(result.syncReady).toBe(false);
    const data = vi.mocked(prisma.job.update).mock.calls[0][0].data as Record<string, unknown>;
    expect(data.resumesFolderId).toBeUndefined();
  });

  it("warns and picks the first spreadsheet when the folder has more than one", async () => {
    vi.mocked(listChildren).mockResolvedValue([
      ...FULL_CHILDREN,
      file("sheet-2", "Old Tracker", MIME_SHEET),
    ]);
    const result = await linkJobFolder("job-1", "folder-1");
    expect(result.trackerSheetId).toBe("sheet-1");
    const w = result.warnings.find((x) => /spreadsheets/i.test(x));
    expect(w).toBeDefined();
    expect(w).toContain("AI Engineer Tracker");
    expect(w).toContain("Old Tracker");
  });

  it("accepts 'JD-' without a space as the JD prefix", async () => {
    vi.mocked(listChildren).mockResolvedValue([file("doc-9", "JD-Backend", MIME_DOC)]);
    const result = await linkJobFolder("job-1", "folder-1");
    expect(result.jdDocId).toBe("doc-9");
  });

  it("only fills sheet/tab fields that are currently null and marks existing ones", async () => {
    vi.mocked(prisma.job.findUnique).mockResolvedValue(
      jobRow({ trackerSheetId: "sheet-existing", masterTabName: "My Master", jdDocId: "doc-old" }) as never
    );
    const result = await linkJobFolder("job-1", "folder-1");
    expect(getSpreadsheetMeta).toHaveBeenCalledWith("sheet-existing");
    expect(result.trackerSheetId).toBe("sheet-existing");
    expect(result.tabs.masterTabName).toBe("My Master");
    expect(result.tabs.statusTabName).toBe("Status");
    expect(result.tabs.detectedBy).toEqual({ master: "existing", status: "header" });
    // A JD doc found in the folder still updates the pointer (folder is the source of truth).
    expect(result.jdDocId).toBe("doc-1");
    const data = vi.mocked(prisma.job.update).mock.calls[0][0].data as Record<string, unknown>;
    expect(data.trackerSheetId).toBeUndefined();
    expect(data.masterTabName).toBeUndefined();
    expect(data.statusTabName).toBe("Status");
    expect(data.responsesTabName).toBe("Form Responses 1");
  });

  it("is not syncReady when headers do not identify master/status tabs", async () => {
    vi.mocked(readHeaderRows).mockResolvedValue({
      "Form Responses 1": ["Timestamp", "Email Address"],
      Candidates: ["Name", "Email"],
      Status: ["Name", "Email"],
    });
    const result = await linkJobFolder("job-1", "folder-1");
    expect(result.tabs.masterTabName).toBeNull();
    expect(result.tabs.statusTabName).toBeNull();
    expect(result.tabs.detectedBy).toEqual({ master: null, status: null });
    expect(result.syncReady).toBe(false);
    expect(result.warnings.some((w) => /master/i.test(w))).toBe(true);
  });
});
