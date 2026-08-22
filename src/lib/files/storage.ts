import fs from "fs";
import path from "path";
import { config } from "@/lib/config";

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ACCEPTED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;

export type AcceptedMimeType = (typeof ACCEPTED_MIME_TYPES)[number];

export function sanitizeFilename(filename: string): string {
  return filename
    .toLowerCase()
    .replace(/[^a-z0-9.-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Save a file buffer to storage. Returns the storage key.
 * Key format: resumes/{candidateId}/{timestamp}-{sanitized-filename}
 */
export async function saveFile(key: string, buffer: Buffer): Promise<string> {
  if (config.STORAGE_TYPE === "local") {
    const uploadDir = config.UPLOAD_DIR;
    const fullPath = path.join(uploadDir, key);
    const dir = path.dirname(fullPath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fullPath, buffer);
    return key;
  }
  // GCS: Phase 3+
  throw new Error("GCS storage not implemented in Phase 1");
}

/**
 * Get a publicly accessible URL for a stored file.
 */
export function getFileUrl(key: string): string {
  if (config.STORAGE_TYPE === "local") {
    return `/uploads/${key}`;
  }
  throw new Error("GCS storage not implemented in Phase 1");
}

/**
 * Delete a file from storage.
 */
export async function deleteFile(key: string): Promise<void> {
  if (config.STORAGE_TYPE === "local") {
    const uploadDir = config.UPLOAD_DIR;
    const fullPath = path.join(uploadDir, key);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    return;
  }
  throw new Error("GCS storage not implemented in Phase 1");
}

/**
 * Build a storage key for a resume file.
 */
export function buildResumeKey(candidateId: string, filename: string): string {
  const timestamp = Date.now();
  const sanitized = sanitizeFilename(filename);
  return `resumes/${candidateId}/${timestamp}-${sanitized}`;
}
