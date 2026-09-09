/**
 * Google Drive wrappers (Phase 5). Every network call goes through
 * withGoogleRetry (counted, one retry on 429/5xx, GoogleApiError on failure).
 */
import { Readable } from "stream";
import { google, type drive_v3 } from "googleapis";
import { getAuthorizedClient } from "@/lib/google/auth";
import { withGoogleRetry } from "@/lib/google/errors";

export const MIME_FOLDER = "application/vnd.google-apps.folder";
export const MIME_SHEET = "application/vnd.google-apps.spreadsheet";
export const MIME_DOC = "application/vnd.google-apps.document";

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string | null;
  webViewLink: string | null;
  size: number | null;
  parents?: string[];
}

const FILE_FIELDS = "id,name,mimeType,modifiedTime,webViewLink,size,parents";
const LIST_FIELDS = `nextPageToken,files(${FILE_FIELDS})`;

async function driveClient(): Promise<drive_v3.Drive> {
  const auth = await getAuthorizedClient();
  return google.drive({ version: "v3", auth });
}

function toDriveFile(f: drive_v3.Schema$File): DriveFile {
  return {
    id: f.id ?? "",
    name: f.name ?? "",
    mimeType: f.mimeType ?? "",
    modifiedTime: f.modifiedTime ?? null,
    webViewLink: f.webViewLink ?? null,
    size: f.size != null && f.size !== "" ? Number(f.size) : null,
    parents: f.parents ?? undefined,
  };
}

function escapeQuery(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export async function listChildren(
  folderId: string,
  opts: { mimeType?: string; pageSize?: number } = {}
): Promise<DriveFile[]> {
  const drive = await driveClient();
  const pageSize = Math.min(Math.max(opts.pageSize ?? 1000, 1), 1000);
  const q = [`'${escapeQuery(folderId)}' in parents`, "trashed = false"]
    .concat(opts.mimeType ? [`mimeType = '${escapeQuery(opts.mimeType)}'`] : [])
    .join(" and ");
  const files: DriveFile[] = [];
  let pageToken: string | undefined;
  do {
    const token = pageToken;
    const { data } = await withGoogleRetry("drive", "files.list", () =>
      drive.files.list({
        q,
        pageSize,
        pageToken: token,
        fields: LIST_FIELDS,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
        orderBy: "name",
      })
    );
    for (const f of data.files ?? []) files.push(toDriveFile(f));
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);
  return files;
}

/** Case-insensitive exact name match among the folder's non-trashed children. */
export async function findChildByName(folderId: string, name: string, mimeType?: string): Promise<DriveFile | null> {
  const wanted = name.trim().toLowerCase();
  const children = await listChildren(folderId, { mimeType });
  return children.find((f) => f.name.trim().toLowerCase() === wanted) ?? null;
}

export async function getFile(id: string): Promise<DriveFile> {
  const drive = await driveClient();
  const { data } = await withGoogleRetry("drive", "files.get", () =>
    drive.files.get({ fileId: id, fields: FILE_FIELDS, supportsAllDrives: true })
  );
  return toDriveFile(data);
}

export async function createFolder(parentId: string, name: string): Promise<DriveFile> {
  const drive = await driveClient();
  const { data } = await withGoogleRetry("drive", "files.create", () =>
    drive.files.create({
      requestBody: { name, mimeType: MIME_FOLDER, parents: [parentId] },
      fields: FILE_FIELDS,
      supportsAllDrives: true,
    })
  );
  return toDriveFile(data);
}

/**
 * Upload a binary file. With `replaceExistingId` the existing file's content
 * (and name) are updated in place so re-uploads never create "(1)" copies.
 */
export async function uploadFile(
  parentId: string,
  name: string,
  mimeType: string,
  buffer: Buffer,
  opts: { replaceExistingId?: string | null } = {}
): Promise<DriveFile> {
  const drive = await driveClient();
  const media = () => ({ mimeType, body: Readable.from(buffer) });
  if (opts.replaceExistingId) {
    const fileId = opts.replaceExistingId;
    const { data } = await withGoogleRetry("drive", "files.update", () =>
      drive.files.update({
        fileId,
        requestBody: { name },
        media: media(),
        fields: FILE_FIELDS,
        supportsAllDrives: true,
      })
    );
    return toDriveFile(data);
  }
  const { data } = await withGoogleRetry("drive", "files.create", () =>
    drive.files.create({
      requestBody: { name, mimeType, parents: [parentId] },
      media: media(),
      fields: FILE_FIELDS,
      supportsAllDrives: true,
    })
  );
  return toDriveFile(data);
}

export async function downloadFile(id: string): Promise<Buffer> {
  const drive = await driveClient();
  const { data } = await withGoogleRetry("drive", "files.get.media", () =>
    drive.files.get({ fileId: id, alt: "media", supportsAllDrives: true }, { responseType: "arraybuffer" })
  );
  return Buffer.from(data as ArrayBuffer);
}

/** Plain-text export of a Google Doc (leading BOM stripped). */
export async function exportDocText(id: string): Promise<string> {
  const drive = await driveClient();
  const { data } = await withGoogleRetry("drive", "files.export", () =>
    drive.files.export({ fileId: id, mimeType: "text/plain" }, { responseType: "text" })
  );
  const text = typeof data === "string" ? data : String(data ?? "");
  return text.replace(/^﻿/, "");
}

export async function trashFile(id: string): Promise<void> {
  const drive = await driveClient();
  await withGoogleRetry("drive", "files.trash", () =>
    drive.files.update({ fileId: id, requestBody: { trashed: true }, supportsAllDrives: true })
  );
}

export async function copyFile(id: string, name: string, parentId: string): Promise<DriveFile> {
  const drive = await driveClient();
  const { data } = await withGoogleRetry("drive", "files.copy", () =>
    drive.files.copy({
      fileId: id,
      requestBody: { name, parents: [parentId] },
      fields: FILE_FIELDS,
      supportsAllDrives: true,
    })
  );
  return toDriveFile(data);
}

// ─── Pure helpers ────────────────────────────────────────────────────────────

const URL_PATTERNS: RegExp[] = [
  /\/file\/d\/([-\w]+)/,
  /\/document\/d\/([-\w]+)/,
  /\/spreadsheets\/d\/([-\w]+)/,
  /\/presentation\/d\/([-\w]+)/,
  /\/folders\/([-\w]+)/,
  /[?&]id=([-\w]+)/,
];

/**
 * Extract a Drive file/folder ID from a Drive/Docs/Sheets URL or a bare ID.
 * Returns null when nothing ID-like is found.
 */
export function extractFileId(urlOrId: string): string | null {
  const input = urlOrId.trim();
  if (!input) return null;
  for (const re of URL_PATTERNS) {
    const m = input.match(re);
    if (m) return m[1];
  }
  if (/^[-\w]{20,}$/.test(input)) return input;
  return null;
}

export function webViewLinkFor(id: string, kind: "file" | "folder" | "doc" | "sheet"): string {
  switch (kind) {
    case "folder":
      return `https://drive.google.com/drive/folders/${id}`;
    case "doc":
      return `https://docs.google.com/document/d/${id}/edit`;
    case "sheet":
      return `https://docs.google.com/spreadsheets/d/${id}/edit`;
    default:
      return `https://drive.google.com/file/d/${id}/view`;
  }
}
