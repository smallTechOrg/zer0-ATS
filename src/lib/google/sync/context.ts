/**
 * Per-run working state shared by the sync phases (spec/data.md → Lifecycle:
 * Sync). Built once by `syncJob()`; every phase reads and mutates it.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import type { ApiCounter } from "@/lib/google/api-counter";
import type { ArchivedReason, SyncPhase, SyncReport, SyncTrigger } from "@/types/prisma-json";
import type { ResolvedHeaders } from "./columns";
import type { MergeResult } from "./merge";
import type { DriveFileLite } from "./resumes";

// ─── Job + settings ──────────────────────────────────────────────────────────

export interface SyncJobInfo {
  id: string;
  title: string;
  status: string;
  trackerSheetId: string;
  masterTabName: string;
  statusTabName: string;
  responsesTabName: string | null;
  resumesFolderId: string;
  submissionsFolderId: string;
  feedbacksFolderId: string;
  /** From OrgSettings.timezone. */
  timezone: string;
  /** NEXT_PUBLIC_APP_URL (for the ATS Link column). */
  appUrl: string;
}

// ─── Read data ───────────────────────────────────────────────────────────────

export interface TabRead {
  title: string;
  /** Numeric sheet id of the tab (for appendDimension). */
  sheetId: number;
  columnCount: number;
  headers: string[];
  /** Data rows (header excluded); data-row index i (1-based) = rows[i - 1]. */
  rows: string[][];
  resolved: ResolvedHeaders;
}

export interface ResponsesRead {
  title: string;
  headers: string[];
  rows: string[][];
  emailCol: number;
  timestampCol: number;
}

export interface ReadData {
  master: TabRead;
  status: TabRead;
  responses: ResponsesRead | null;
  resumeFiles: DriveFileLite[];
  submissionDocs: DriveFileLite[];
  feedbackDocs: DriveFileLite[];
}

// ─── Applications + rows ─────────────────────────────────────────────────────

export const APP_INCLUDE = {
  candidate: { include: { profile: true } },
  score: true,
  formResponse: true,
  syncSnapshot: true,
  feedbacks: true,
} satisfies Prisma.ApplicationInclude;

export type AppRecord = Prisma.ApplicationGetPayload<{ include: typeof APP_INCLUDE }>;

export interface SheetRowRef {
  /** 1-based data-row index (header excluded). Sheet row = index + 1. */
  index: number;
  cells: string[];
}

export type RowClass = "EXISTING" | "REAPPEARED" | "NEW" | "ARCHIVE" | "APPEND";

/** One unit of work: a sheet row and/or an application of this job. */
export interface WorkItem {
  email: string;
  cls: RowClass;
  /** Null for NEW until step 4 creates the application (dry runs keep it null). */
  app: AppRecord | null;
  masterRow: SheetRowRef | null;
  statusRow: SheetRowRef | null;
  archivedReason: ArchivedReason | null;
  /** Step 3 result; null when the row was skipped by the fast path. */
  merge: MergeResult | null;
  /** Snapshot values to carry forward when `merge` is null. */
  baseValues: Record<string, string> | undefined;
  masterHash: string | null;
  statusHash: string | null;
  /** Field keys whose pull failed validation this run (never pushed back). */
  erroredKeys: Set<string>;
  flags: {
    /** ≥ 1 field pulled this run. */
    pulled: boolean;
    /** A CandidateProfile column was pulled this run (suppresses parse, triggers score). */
    profilePulled: boolean;
    /** Resume Link pulled or a new resume linked this run. */
    resumeChanged: boolean;
    parsed: boolean;
    scored: boolean;
    formChanged: boolean;
  };
  /** Step 9 bookkeeping. */
  push: {
    cellsWritten: number;
    appendedMasterRow: number | null;
    appendedStatusRow: number | null;
    /** Values written (or planned) for the snapshot. */
    written: Record<string, string>;
  };
}

// ─── Context ─────────────────────────────────────────────────────────────────

export interface SyncContext {
  job: SyncJobInfo;
  clock: Date;
  dryRun: boolean;
  trigger: SyncTrigger;
  syncRunId: string;
  report: SyncReport;
  counter: ApiCounter;
  /** Resume parsing, AI scoring and feedback-doc AI parsing are skipped when false. */
  aiEnabled: boolean;
  /** Set once step 1 completes. */
  data: ReadData | null;
  items: WorkItem[];
  aiCalls: { parse: number; score: number; feedback: number };
  /** The phase currently running (for error attribution). */
  phase: SyncPhase;
  addError(phase: SyncPhase, message: string, extra?: { rowIndex?: number; email?: string; fileId?: string }): void;
  saveProgress(): Promise<void>;
}

export interface CreateContextInput {
  job: SyncJobInfo;
  clock: Date;
  dryRun: boolean;
  trigger: SyncTrigger;
  syncRunId: string;
  report: SyncReport;
  counter: ApiCounter;
  aiEnabled?: boolean;
}

export function createContext(input: CreateContextInput): SyncContext {
  const ctx: SyncContext = {
    ...input,
    aiEnabled: input.aiEnabled ?? false,
    data: null,
    items: [],
    aiCalls: { parse: 0, score: 0, feedback: 0 },
    phase: "read",
    addError(phase, message, extra) {
      ctx.report.errors.push({ phase, message, ...(extra ?? {}) });
      logger.warn(
        { operation: "sync.job", jobId: ctx.job.id, syncRunId: ctx.syncRunId, phase, ...(extra ?? {}), errorMessage: message },
        "Sync error recorded"
      );
    },
    async saveProgress() {
      ctx.report.apiCalls = ctx.counter.calls;
      await prisma.syncRun.update({
        where: { id: ctx.syncRunId },
        data: { report: JSON.stringify(ctx.report) },
      });
    },
  };
  return ctx;
}

export function newWorkItem(email: string, cls: RowClass, app: AppRecord | null): WorkItem {
  return {
    email,
    cls,
    app,
    masterRow: null,
    statusRow: null,
    archivedReason: null,
    merge: null,
    baseValues: undefined,
    masterHash: null,
    statusHash: null,
    erroredKeys: new Set(),
    flags: { pulled: false, profilePulled: false, resumeChanged: false, parsed: false, scored: false, formChanged: false },
    push: { cellsWritten: 0, appendedMasterRow: null, appendedStatusRow: null, written: {} },
  };
}

/** Data-row index (1-based, header excluded) → 1-based sheet row. */
export function dataRowToSheetRow(index: number): number {
  return index + 1;
}

/** 0-based header column index → 1-based sheet column. */
export function colIndexToSheetCol(index: number): number {
  return index + 1;
}

/** Items that currently represent a live (non-archived) application. */
export function liveItems(ctx: SyncContext): WorkItem[] {
  return ctx.items.filter((i) => i.app !== null && i.cls !== "ARCHIVE");
}
