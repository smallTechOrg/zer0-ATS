/**
 * Storage adapter: local disk (as built in Phase 1) or Google Drive (Phase 5).
 * Drive keys are `drive:<fileId>`; local keys are relative paths under
 * UPLOAD_DIR. `googleapis` is never imported here — only the Drive wrappers.
 */
import fs from "fs";
import path from "path";
import { config } from "@/lib/config";
import { uploadFile, trashFile, webViewLinkFor } from "@/lib/google/drive";
import { fullName } from "@/lib/names";

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ACCEPTED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;

export type AcceptedMimeType = (typeof ACCEPTED_MIME_TYPES)[number];

const DRIVE_KEY_PREFIX = "drive:";

/** STORAGE_TYPE=drive but the job has no linked resumes folder. */
export class DriveFolderNotLinkedError extends Error {
  constructor(message = "Job has no linked Drive resumes folder — link the job folder first") {
    super(message);
    this.name = "DriveFolderNotLinkedError";
  }
}

export interface SaveFileOptions {
  filename: string;
  mimeType: string;
  driveFolderId?: string | null;
  replaceDriveFileId?: string | null;
}

export function sanitizeFilename(filename: string): string {
  return filename
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function isDriveKey(key: string): boolean {
  return key.startsWith(DRIVE_KEY_PREFIX);
}

export function driveFileIdFromKey(key: string): string | null {
  if (!isDriveKey(key)) return null;
  const id = key.slice(DRIVE_KEY_PREFIX.length).trim();
  return id.length > 0 ? id : null;
}

/** File extension (no dot) for an accepted MIME type; "bin" for anything else. */
export function extensionForMime(mime: string): string {
  switch (mime) {
    case "application/pdf":
      return "pdf";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return "docx";
    case "application/msword":
      return "doc";
    default:
      return "bin";
  }
}

/** `"<First> <Last> - Resume.pdf"` — the human-readable Drive filename. */
export function buildDriveFilename(
  first: string,
  last: string,
  kind: "Resume" | "Cover Letter",
  ext: string
): string {
  const cleanExt = ext.replace(/^\.+/, "").trim() || "bin";
  return `${fullName(first, last)} - ${kind}.${cleanExt}`;
}

/**
 * Save a file buffer to storage. Returns the storage key.
 * local: the given key (path under UPLOAD_DIR). drive: `drive:<fileId>`.
 */
export async function saveFile(key: string, buffer: Buffer, opts?: SaveFileOptions): Promise<string> {
  if (config.STORAGE_TYPE === "local") {
    const uploadDir = config.UPLOAD_DIR;
    const fullPath = path.join(uploadDir, key);
    const dir = path.dirname(fullPath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fullPath, buffer);
    return key;
  }
  if (config.STORAGE_TYPE === "drive") {
    if (!opts) throw new Error("saveFile: SaveFileOptions are required when STORAGE_TYPE=drive");
    if (!opts.driveFolderId) throw new DriveFolderNotLinkedError();
    const file = await uploadFile(opts.driveFolderId, opts.filename, opts.mimeType, buffer, {
      replaceExistingId: opts.replaceDriveFileId ?? null,
    });
    return `${DRIVE_KEY_PREFIX}${file.id}`;
  }
  throw new Error("STORAGE_TYPE=gcs is not implemented — use local or drive");
}

/**
 * URL for a stored file. local: /uploads/<key>; drive: the webViewLink built
 * from the file id (no API call).
 */
export async function getFileUrl(key: string): Promise<string> {
  const driveId = driveFileIdFromKey(key);
  if (driveId) return webViewLinkFor(driveId, "file");
  if (config.STORAGE_TYPE === "local" || config.STORAGE_TYPE === "drive") {
    return `/uploads/${key}`;
  }
  throw new Error("STORAGE_TYPE=gcs is not implemented — use local or drive");
}

/**
 * Delete a file from storage. Drive keys are trashed (recoverable from the
 * Drive UI); local keys are unlinked. Missing local files are a no-op.
 */
export async function deleteFile(key: string): Promise<void> {
  const driveId = driveFileIdFromKey(key);
  if (driveId) {
    await trashFile(driveId);
    return;
  }
  if (config.STORAGE_TYPE === "local" || config.STORAGE_TYPE === "drive") {
    const uploadDir = config.UPLOAD_DIR;
    const fullPath = path.join(uploadDir, key);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    return;
  }
  throw new Error("STORAGE_TYPE=gcs is not implemented — use local or drive");
}

/**
 * Build a local storage key for a resume file.
 * Key format: resumes/{candidateId}/{timestamp}-{sanitized-filename}
 */
export function buildResumeKey(candidateId: string, filename: string): string {
  const timestamp = Date.now();
  const sanitized = sanitizeFilename(filename);
  return `resumes/${candidateId}/${timestamp}-${sanitized}`;
}
