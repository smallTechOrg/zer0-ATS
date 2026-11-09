import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Drive wrapper mock (no googleapis, no network) ───────────────────────────
const { uploadFile, trashFile, getFile, mockConfig, mkdirSync, writeFileSync, unlinkSync, existsSync } = vi.hoisted(() => ({
  uploadFile: vi.fn(),
  trashFile: vi.fn(),
  getFile: vi.fn(),
  mockConfig: { STORAGE_TYPE: "drive" as "local" | "gcs" | "drive", UPLOAD_DIR: "./uploads-test-storage" },
  mkdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  unlinkSync: vi.fn(),
  existsSync: vi.fn(() => true),
}));

vi.mock("@/lib/google/drive", () => ({
  uploadFile,
  trashFile,
  getFile,
  webViewLinkFor: (id: string, kind: string) =>
    kind === "file" ? `https://drive.google.com/file/d/${id}/view` : `https://drive.google.com/drive/folders/${id}`,
}));

// ── Config mock: STORAGE_TYPE toggled per test ───────────────────────────────
vi.mock("@/lib/config", () => ({ config: mockConfig }));

// ── fs mock so the local path never touches disk ─────────────────────────────
vi.mock("fs", () => ({
  default: { mkdirSync, writeFileSync, unlinkSync, existsSync },
  mkdirSync,
  writeFileSync,
  unlinkSync,
  existsSync,
}));

import {
  saveFile,
  getFileUrl,
  deleteFile,
  isDriveKey,
  driveFileIdFromKey,
  buildDriveFilename,
  extensionForMime,
  DriveFolderNotLinkedError,
} from "@/lib/files/storage";

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("storage adapter — STORAGE_TYPE=drive", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.STORAGE_TYPE = "drive";
    uploadFile.mockResolvedValue({ id: "file-123", name: "x", mimeType: PDF, modifiedTime: null, webViewLink: null, size: 3 });
    trashFile.mockResolvedValue(undefined);
  });

  it("saveFile uploads into the folder with the filename and returns drive:<id>", async () => {
    const buf = Buffer.from("pdf");
    const key = await saveFile("resumes/c1/ignored.pdf", buf, {
      filename: "Jane Smith - Resume.pdf",
      mimeType: PDF,
      driveFolderId: "folder-abc",
    });
    expect(key).toBe("drive:file-123");
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(uploadFile).toHaveBeenCalledWith("folder-abc", "Jane Smith - Resume.pdf", PDF, buf, {
      replaceExistingId: null,
    });
    expect(writeFileSync).not.toHaveBeenCalled();
  });

  it("saveFile passes replaceDriveFileId through as replaceExistingId", async () => {
    uploadFile.mockResolvedValue({ id: "old-1", name: "x", mimeType: PDF, modifiedTime: null, webViewLink: null, size: 1 });
    const key = await saveFile("k", Buffer.from("a"), {
      filename: "Jane Smith - Resume.pdf",
      mimeType: PDF,
      driveFolderId: "folder-abc",
      replaceDriveFileId: "old-1",
    });
    expect(key).toBe("drive:old-1");
    expect(uploadFile.mock.calls[0][4]).toEqual({ replaceExistingId: "old-1" });
  });

  it("saveFile throws DriveFolderNotLinkedError when no folder is linked (null and undefined)", async () => {
    await expect(
      saveFile("k", Buffer.from("a"), { filename: "f.pdf", mimeType: PDF, driveFolderId: null })
    ).rejects.toBeInstanceOf(DriveFolderNotLinkedError);
    await expect(saveFile("k", Buffer.from("a"), { filename: "f.pdf", mimeType: PDF })).rejects.toBeInstanceOf(
      DriveFolderNotLinkedError
    );
    expect(uploadFile).not.toHaveBeenCalled();
  });

  it("saveFile propagates Drive wrapper errors", async () => {
    uploadFile.mockRejectedValueOnce(new Error("boom"));
    await expect(
      saveFile("k", Buffer.from("a"), { filename: "f.pdf", mimeType: PDF, driveFolderId: "folder" })
    ).rejects.toThrow("boom");
  });

  it("getFileUrl builds the webViewLink for drive keys without an API call", async () => {
    const url = await getFileUrl("drive:abc-DEF_123");
    expect(url).toBe("https://drive.google.com/file/d/abc-DEF_123/view");
    expect(getFile).not.toHaveBeenCalled();
    expect(uploadFile).not.toHaveBeenCalled();
  });

  it("deleteFile trashes the Drive file for drive keys", async () => {
    await deleteFile("drive:file-9");
    expect(trashFile).toHaveBeenCalledWith("file-9");
    expect(unlinkSync).not.toHaveBeenCalled();
  });

  it("deleteFile on a legacy local key while STORAGE_TYPE=drive unlinks locally", async () => {
    await deleteFile("resumes/c1/1-old.pdf");
    expect(trashFile).not.toHaveBeenCalled();
    expect(unlinkSync).toHaveBeenCalledTimes(1);
  });
});

describe("storage adapter — STORAGE_TYPE=local unchanged", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig.STORAGE_TYPE = "local";
  });

  it("saveFile writes under UPLOAD_DIR and returns the key", async () => {
    const key = await saveFile("resumes/c1/1-resume.pdf", Buffer.from("x"), {
      filename: "Jane Smith - Resume.pdf",
      mimeType: PDF,
      driveFolderId: null,
    });
    expect(key).toBe("resumes/c1/1-resume.pdf");
    expect(mkdirSync).toHaveBeenCalledTimes(1);
    expect(writeFileSync).toHaveBeenCalledTimes(1);
    expect(String(writeFileSync.mock.calls[0][0])).toContain("resumes/c1/1-resume.pdf");
    expect(uploadFile).not.toHaveBeenCalled();
  });

  it("saveFile works without options (legacy call shape)", async () => {
    await expect(saveFile("resumes/c1/2-r.pdf", Buffer.from("x"))).resolves.toBe("resumes/c1/2-r.pdf");
  });

  it("getFileUrl returns /uploads/<key>", async () => {
    await expect(getFileUrl("resumes/c1/1-resume.pdf")).resolves.toBe("/uploads/resumes/c1/1-resume.pdf");
  });

  it("deleteFile unlinks an existing file and is a no-op when missing", async () => {
    await deleteFile("resumes/c1/1-resume.pdf");
    expect(unlinkSync).toHaveBeenCalledTimes(1);
    existsSync.mockReturnValueOnce(false);
    await deleteFile("resumes/c1/missing.pdf");
    expect(unlinkSync).toHaveBeenCalledTimes(1);
  });
});

describe("storage adapter — STORAGE_TYPE=gcs", () => {
  it("saveFile throws a clear not-implemented error", async () => {
    mockConfig.STORAGE_TYPE = "gcs";
    await expect(saveFile("k", Buffer.from("x"), { filename: "f.pdf", mimeType: PDF })).rejects.toThrow(
      /gcs is not implemented/
    );
    mockConfig.STORAGE_TYPE = "drive";
  });
});

describe("pure helpers", () => {
  it("isDriveKey / driveFileIdFromKey", () => {
    expect(isDriveKey("drive:abc")).toBe(true);
    expect(isDriveKey("resumes/c/1.pdf")).toBe(false);
    expect(driveFileIdFromKey("drive:abc")).toBe("abc");
    expect(driveFileIdFromKey("drive:")).toBeNull();
    expect(driveFileIdFromKey("resumes/c/1.pdf")).toBeNull();
  });

  it("extensionForMime maps pdf/docx and falls back to bin", () => {
    expect(extensionForMime(PDF)).toBe("pdf");
    expect(extensionForMime(DOCX)).toBe("docx");
    expect(extensionForMime("image/png")).toBe("bin");
  });

  it("buildDriveFilename formats '<First> <Last> - <Kind>.<ext>'", () => {
    expect(buildDriveFilename("Jane", "Smith", "Resume", "pdf")).toBe("Jane Smith - Resume.pdf");
    expect(buildDriveFilename("Jane", "Smith", "Cover Letter", "docx")).toBe("Jane Smith - Cover Letter.docx");
    expect(buildDriveFilename("  Sai  ", "Krishna V.", "Resume", ".pdf")).toBe("Sai Krishna V. - Resume.pdf");
    expect(buildDriveFilename("Madonna", "", "Resume", "pdf")).toBe("Madonna - Resume.pdf");
    expect(buildDriveFilename("A", "B", "Resume", "")).toBe("A B - Resume.bin");
  });
});
