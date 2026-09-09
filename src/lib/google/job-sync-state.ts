/**
 * Pure helpers describing a Job's Drive/sheet state (spec/data.md → Job):
 *  - Drive-linked: driveFolderId + the three subfolder IDs are set.
 *  - Sync-ready:   Drive-linked AND trackerSheetId + masterTabName + statusTabName
 *                  are set (responsesTabName is optional).
 * No Prisma, no googleapis.
 */
import { webViewLinkFor } from "@/lib/google/drive";

export interface JobSyncFields {
  driveFolderId: string | null;
  resumesFolderId: string | null;
  submissionsFolderId: string | null;
  feedbacksFolderId: string | null;
  jdDocId: string | null;
  trackerSheetId: string | null;
  masterTabName: string | null;
  statusTabName: string | null;
  responsesTabName: string | null;
}

export type DriveLink = { id: string; webViewLink: string } | null;

export interface JobDriveLinks {
  folder: DriveLink;
  resumes: DriveLink;
  submissions: DriveLink;
  feedbacks: DriveLink;
  jd: DriveLink;
  sheet: DriveLink;
}

export interface LastSyncSummary {
  pulledCreated: number;
  pulledUpdated: number;
  pushed: number;
  conflicts: number;
  archived: number;
  errors: number;
}

type LinkedFields = Pick<JobSyncFields, "driveFolderId" | "resumesFolderId" | "submissionsFolderId" | "feedbacksFolderId">;
type ReadyFields = LinkedFields & Pick<JobSyncFields, "trackerSheetId" | "masterTabName" | "statusTabName">;

export function isDriveLinked(job: LinkedFields): boolean {
  return Boolean(job.driveFolderId && job.resumesFolderId && job.submissionsFolderId && job.feedbacksFolderId);
}

export function isSyncReady(job: ReadyFields): boolean {
  return isDriveLinked(job) && Boolean(job.trackerSheetId && job.masterTabName && job.statusTabName);
}

function link(id: string | null, kind: "folder" | "doc" | "sheet"): DriveLink {
  return id ? { id, webViewLink: webViewLinkFor(id, kind) } : null;
}

/** Links derived from stored IDs only — never calls Google. */
export function jobDriveLinks(job: Omit<JobSyncFields, "masterTabName" | "statusTabName" | "responsesTabName">): JobDriveLinks {
  return {
    folder: link(job.driveFolderId, "folder"),
    resumes: link(job.resumesFolderId, "folder"),
    submissions: link(job.submissionsFolderId, "folder"),
    feedbacks: link(job.feedbacksFolderId, "folder"),
    jd: link(job.jdDocId, "doc"),
    sheet: link(job.trackerSheetId, "sheet"),
  };
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** Six-counter summary from a SyncRun.report JSON string; null when absent or unparseable. */
export function lastSyncSummaryFromReport(reportJson: string | null): LastSyncSummary | null {
  if (!reportJson) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(reportJson);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const r = parsed as Record<string, unknown>;
  const errors = Array.isArray(r.errors) ? r.errors.length : num(r.errors);
  return {
    pulledCreated: num(r.pulledCreated),
    pulledUpdated: num(r.pulledUpdated),
    pushed: num(r.pushed),
    conflicts: num(r.conflicts),
    archived: num(r.archived),
    errors,
  };
}
