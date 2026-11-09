/**
 * Link a Job to its Drive role folder (spec/api.md → POST /api/jobs/[id]/link-drive).
 *
 * One `listChildren` of the role folder serves subfolder, JD-doc and spreadsheet
 * discovery (same semantics as three case-insensitive findChildByName calls,
 * one Drive call instead of five). Sheet/tab fields are filled only when
 * currently null; subfolder/JD pointers follow what the folder contains.
 */
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { createFolder, getFile, listChildren, MIME_DOC, MIME_FOLDER, MIME_SHEET, type DriveFile } from "@/lib/google/drive";
import { getSpreadsheetMeta, readHeaderRows } from "@/lib/google/sheets";
import { detectTabs } from "@/lib/google/sync/columns";
import { isSyncReady } from "@/lib/google/job-sync-state";

export const SUBFOLDER_NAMES = {
  resumes: "Candidate Resumes",
  submissions: "Candidate Submissions",
  feedbacks: "Candidate Feedbacks",
} as const;

export const JD_TITLE_PATTERN = /^JD\s*-/i;

/** Thrown when the given ID does not point at a folder; routes map it to 422. */
export class LinkValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinkValidationError";
  }
}

export interface LinkedSubfolder {
  id: string;
  created: boolean;
}

export type DetectedBy = "header" | "existing" | null;

export interface LinkDriveResult {
  driveFolderId: string;
  folderName: string;
  resumes: LinkedSubfolder | null;
  submissions: LinkedSubfolder | null;
  feedbacks: LinkedSubfolder | null;
  jdDocId: string | null;
  trackerSheetId: string | null;
  tabs: {
    available: string[];
    responsesTabName: string | null;
    masterTabName: string | null;
    statusTabName: string | null;
    detectedBy: { master: DetectedBy; status: DetectedBy };
  };
  syncReady: boolean;
  warnings: string[];
}

export interface LinkJobFolderOptions {
  createMissing?: boolean;
}

interface SubfolderOutcome {
  value: LinkedSubfolder | null;
  warning: string | null;
}

async function resolveSubfolder(
  parentId: string,
  children: DriveFile[],
  name: string,
  createMissing: boolean
): Promise<SubfolderOutcome> {
  const wanted = name.toLowerCase();
  const found = children.find((f) => f.mimeType === MIME_FOLDER && f.name.trim().toLowerCase() === wanted);
  if (found) return { value: { id: found.id, created: false }, warning: null };
  if (!createMissing) return { value: null, warning: `Missing subfolder "${name}" (createMissing=false)` };
  const created = await createFolder(parentId, name);
  return { value: { id: created.id, created: true }, warning: null };
}

export async function linkJobFolder(
  jobId: string,
  folderId: string,
  opts: LinkJobFolderOptions = {}
): Promise<LinkDriveResult> {
  const createMissing = opts.createMissing ?? true;
  const warnings: string[] = [];

  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) throw new Error(`Job ${jobId} not found`);

  const folder = await getFile(folderId);
  if (folder.mimeType !== MIME_FOLDER) {
    throw new LinkValidationError(`Drive item "${folder.name}" (${folderId}) is not a folder`);
  }

  const children = await listChildren(folderId);

  // ── Fixed subfolders ────────────────────────────────────────────────────────
  const resumes = await resolveSubfolder(folderId, children, SUBFOLDER_NAMES.resumes, createMissing);
  const submissions = await resolveSubfolder(folderId, children, SUBFOLDER_NAMES.submissions, createMissing);
  const feedbacks = await resolveSubfolder(folderId, children, SUBFOLDER_NAMES.feedbacks, createMissing);
  for (const w of [resumes.warning, submissions.warning, feedbacks.warning]) if (w) warnings.push(w);

  // ── JD doc ──────────────────────────────────────────────────────────────────
  const jdDocs = children.filter((f) => f.mimeType === MIME_DOC && JD_TITLE_PATTERN.test(f.name.trim()));
  const jdDocId = jdDocs[0]?.id ?? null;
  if (!jdDocId) warnings.push('No JD Google Doc found (expected a title starting with "JD - ")');
  else if (jdDocs.length > 1) warnings.push(`Multiple JD docs found; using "${jdDocs[0].name}"`);

  // ── Tracker spreadsheet ─────────────────────────────────────────────────────
  const sheets = children.filter((f) => f.mimeType === MIME_SHEET);
  let discoveredSheetId: string | null = null;
  if (sheets.length === 0) {
    if (!job.trackerSheetId) warnings.push("No spreadsheet found in the folder; set trackerSheetId manually");
  } else {
    discoveredSheetId = sheets[0].id;
    if (sheets.length > 1) {
      warnings.push(
        `Folder contains ${sheets.length} spreadsheets (${sheets.map((s) => `"${s.name}"`).join(", ")}); using "${sheets[0].name}"`
      );
    }
  }
  const trackerSheetId = job.trackerSheetId ?? discoveredSheetId;

  // ── Tabs ────────────────────────────────────────────────────────────────────
  let available: string[] = [];
  let responsesTabName = job.responsesTabName;
  let masterTabName = job.masterTabName;
  let statusTabName = job.statusTabName;
  const detectedBy: LinkDriveResult["tabs"]["detectedBy"] = {
    master: job.masterTabName ? "existing" : null,
    status: job.statusTabName ? "existing" : null,
  };

  if (trackerSheetId) {
    const meta = await getSpreadsheetMeta(trackerSheetId);
    available = meta.tabs.map((t) => t.title);
    const headers = await readHeaderRows(trackerSheetId, available);
    const detected = detectTabs(available.map((title) => ({ title, headers: headers[title] ?? [] })));
    if (!responsesTabName) responsesTabName = detected.responsesTabName;
    if (!masterTabName) {
      masterTabName = detected.masterTabName;
      detectedBy.master = detected.detectedBy.master;
    }
    if (!statusTabName) {
      statusTabName = detected.statusTabName;
      detectedBy.status = detected.detectedBy.status;
    }
    if (!masterTabName) warnings.push('Could not detect the master tab (no header "Recruiter Notes"); pick it in the UI');
    if (!statusTabName) warnings.push('Could not detect the status tab (no header "Screening Form Filled"); pick it in the UI');
    if (!responsesTabName) warnings.push('No "Form Responses" tab found; the responses phase will be skipped');
  }

  // ── Persist (folder pointers follow the folder; sheet/tab fields fill-only-when-null) ──
  const data: Record<string, string> = { driveFolderId: folderId };
  if (resumes.value) data.resumesFolderId = resumes.value.id;
  if (submissions.value) data.submissionsFolderId = submissions.value.id;
  if (feedbacks.value) data.feedbacksFolderId = feedbacks.value.id;
  if (jdDocId) data.jdDocId = jdDocId;
  if (!job.trackerSheetId && trackerSheetId) data.trackerSheetId = trackerSheetId;
  if (!job.responsesTabName && responsesTabName) data.responsesTabName = responsesTabName;
  if (!job.masterTabName && masterTabName) data.masterTabName = masterTabName;
  if (!job.statusTabName && statusTabName) data.statusTabName = statusTabName;

  const updated = await prisma.job.update({ where: { id: jobId }, data });
  const syncReady = isSyncReady(updated);

  logger.info(
    { operation: "job.linkDrive", jobId, driveFolderId: folderId, trackerSheetId, syncReady, warnings: warnings.length },
    "Job linked to Drive folder"
  );

  return {
    driveFolderId: folderId,
    folderName: folder.name,
    resumes: resumes.value,
    submissions: submissions.value,
    feedbacks: feedbacks.value,
    jdDocId: jdDocId ?? job.jdDocId,
    trackerSheetId,
    tabs: { available, responsesTabName, masterTabName, statusTabName, detectedBy },
    syncReady,
    warnings,
  };
}
