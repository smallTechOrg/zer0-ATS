/**
 * Typed errors raised by the sync orchestrator (spec/api.md → Google errors,
 * POST /api/jobs/[id]/sync) and their HTTP mapping.
 */
import type { NextResponse } from "next/server";
import { err } from "@/lib/api-response";
import { googleErrorResponse } from "@/lib/google/errors";
import type { SyncReport } from "@/types/prisma-json";

export { GoogleApiError, GoogleNotConfiguredError, GoogleNotConnectedError } from "@/lib/google/errors";

/** The job id does not exist. */
export class SyncJobNotFoundError extends Error {
  constructor(readonly jobId: string) {
    super(`Job ${jobId} not found`);
    this.name = "SyncJobNotFoundError";
  }
}

/** Job lacks `driveFolderId` or one of the three subfolder IDs. */
export class DriveFolderNotLinkedError extends Error {
  constructor(readonly jobId: string, message = "Job is not linked to a Drive folder") {
    super(message);
    this.name = "DriveFolderNotLinkedError";
  }
}

/** Job lacks `trackerSheetId`, `masterTabName` or `statusTabName`. */
export class SheetNotConfiguredError extends Error {
  constructor(readonly jobId: string, message = "Tracker sheet or its master/status tabs are not configured") {
    super(message);
    this.name = "SheetNotConfiguredError";
  }
}

/** A configured tab title is not in the spreadsheet. */
export class TabNotFoundError extends Error {
  constructor(readonly tab: string, readonly availableTabs: string[]) {
    super(`Tab "${tab}" was not found in the tracker sheet`);
    this.name = "TabNotFoundError";
  }
}

/** A RUNNING SyncRun exists for the job. */
export class SyncInProgressError extends Error {
  constructor(readonly syncRunId: string, readonly startedAt: Date) {
    super("A sync is already running for this job");
    this.name = "SyncInProgressError";
  }
}

/** The run itself failed (status FAILED); carries the partial report. */
export class SyncFailedError extends Error {
  constructor(readonly report: SyncReport, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "SyncFailedError";
  }
}

/**
 * Map a sync error to the spec'd API response, or null when the error is not
 * one of ours (caller falls back to its own handling).
 */
export function syncErrorResponse(e: unknown): NextResponse | null {
  if (e instanceof SyncJobNotFoundError) return err("NOT_FOUND", e.message, 404);
  if (e instanceof SyncInProgressError) {
    return err("SYNC_IN_PROGRESS", e.message, 409, {
      syncRunId: e.syncRunId,
      startedAt: e.startedAt.toISOString(),
    });
  }
  if (e instanceof DriveFolderNotLinkedError) return err("DRIVE_FOLDER_NOT_LINKED", e.message, 400);
  if (e instanceof SheetNotConfiguredError) return err("SHEET_NOT_CONFIGURED", e.message, 400);
  if (e instanceof TabNotFoundError) {
    return err("TAB_NOT_FOUND", e.message, 422, { tab: e.tab, availableTabs: e.availableTabs });
  }
  if (e instanceof SyncFailedError) {
    return err("INTERNAL_ERROR", `Sync failed: ${e.message}`, 500, { report: e.report });
  }
  return googleErrorResponse(e);
}
