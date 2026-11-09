/**
 * Sync orchestrator (spec/data.md → Lifecycle: Sync): preconditions, the
 * SyncRun row, steps 1–11 in order with progressive report writes, snapshot
 * commit and error capture.
 */
import type { Job } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { config } from "@/lib/config";
import { getAuthorizedClient, isConnected } from "@/lib/google/auth";
import { runWithApiCounter, type ApiCounter } from "@/lib/google/api-counter";
import { emptySyncReport, type SyncReport, type SyncTrigger } from "@/types/prisma-json";
import { createContext, type SyncContext, type SyncJobInfo, type WorkItem } from "./context";
import {
  DriveFolderNotLinkedError,
  GoogleNotConnectedError,
  SheetNotConfiguredError,
  SyncFailedError,
  SyncInProgressError,
  SyncJobNotFoundError,
  TabNotFoundError,
} from "./errors";
import { applyPulls, matchRows, mergeAll, pullDocs, pullFormResponses, pullResumes, readSheet, reloadApps, runAi, syncJdDoc } from "./pull";
import { computeRowHashes, ensureAtsColumns, planPushes, writePushes } from "./push";
import { commitSnapshots, type SnapshotEntry } from "./snapshot";

export * from "./errors";
export type { SyncContext, SyncJobInfo, WorkItem } from "./context";

export const STALE_RUN_MS = 30 * 60 * 1000;

export interface SyncOptions {
  dryRun?: boolean;
  trigger?: SyncTrigger;
  /** Resume parsing, AI scoring and feedback-doc AI parsing. Defaults to false (opt in) everywhere — UI routes, CLI, and the scheduled/internal sync alike. */
  aiEnabled?: boolean;
}

// ─── Job state helpers (mirrors src/lib/google/job-sync-state.ts semantics) ──

type JobLinkFields = Pick<
  Job,
  "driveFolderId" | "resumesFolderId" | "submissionsFolderId" | "feedbacksFolderId" | "trackerSheetId" | "masterTabName" | "statusTabName"
>;

export function isDriveLinked(job: JobLinkFields): boolean {
  return Boolean(job.driveFolderId && job.resumesFolderId && job.submissionsFolderId && job.feedbacksFolderId);
}

export function isSyncReady(job: JobLinkFields): boolean {
  return isDriveLinked(job) && Boolean(job.trackerSheetId && job.masterTabName && job.statusTabName);
}

// ─── Preconditions ───────────────────────────────────────────────────────────

async function requireConnected(): Promise<void> {
  if (!(await isConnected())) throw new GoogleNotConnectedError("NOT_CONNECTED");
  await getAuthorizedClient();
}

async function loadJobInfo(jobId: string): Promise<SyncJobInfo> {
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) throw new SyncJobNotFoundError(jobId);
  if (!isDriveLinked(job)) throw new DriveFolderNotLinkedError(jobId);
  if (!isSyncReady(job)) throw new SheetNotConfiguredError(jobId);
  const settings = await prisma.orgSettings.findUnique({ where: { id: "singleton" }, select: { timezone: true } });
  return {
    id: job.id,
    title: job.title,
    status: job.status,
    trackerSheetId: job.trackerSheetId as string,
    masterTabName: job.masterTabName as string,
    statusTabName: job.statusTabName as string,
    responsesTabName: job.responsesTabName,
    resumesFolderId: job.resumesFolderId as string,
    submissionsFolderId: job.submissionsFolderId as string,
    feedbacksFolderId: job.feedbacksFolderId as string,
    timezone: settings?.timezone ?? "Asia/Kolkata",
    appUrl: config.NEXT_PUBLIC_APP_URL,
  };
}

/** Fail RUNNING runs older than 30 min; throw when a live RUNNING run exists. */
async function guardInProgress(jobId: string, now: Date): Promise<void> {
  const running = await prisma.syncRun.findMany({ where: { jobId, status: "RUNNING" }, orderBy: { startedAt: "desc" } });
  for (const run of running) {
    if (now.getTime() - run.startedAt.getTime() > STALE_RUN_MS) {
      await prisma.syncRun.update({ where: { id: run.id }, data: { status: "FAILED", finishedAt: now } });
      logger.warn({ operation: "sync.job", jobId, syncRunId: run.id }, "Stale RUNNING sync run marked FAILED");
      continue;
    }
    throw new SyncInProgressError(run.id, run.startedAt);
  }
}

// ─── Snapshot entries ────────────────────────────────────────────────────────

function snapshotEntries(ctx: SyncContext): SnapshotEntry[] {
  const entries: SnapshotEntry[] = [];
  for (const item of ctx.items) {
    const app = item.app;
    if (!app || item.cls === "ARCHIVE" || app.archivedAt !== null) continue;
    if (item.cls === "APPEND" && item.push.appendedMasterRow === null) continue;
    const hashes = computeRowHashes(item, ctx);
    const prev = app.syncSnapshot;
    entries.push({
      applicationId: app.id,
      values: { ...(item.merge?.nextValues ?? item.baseValues ?? {}), ...item.push.written },
      masterRowIndex: item.masterRow?.index ?? item.push.appendedMasterRow ?? (item.cls === "EXISTING" ? (prev?.masterRowIndex ?? null) : null),
      statusRowIndex: item.statusRow?.index ?? item.push.appendedStatusRow ?? (item.cls === "EXISTING" ? (prev?.statusRowIndex ?? null) : null),
      responsesRowIndex: app.formResponse?.sheetRowIndex ?? prev?.responsesRowIndex ?? null,
      masterRowHash: hashes.master,
      statusRowHash: hashes.status,
    });
  }
  return entries;
}

// ─── syncJob ─────────────────────────────────────────────────────────────────

async function runPhases(ctx: SyncContext): Promise<void> {
  ctx.phase = "read";
  await readSheet(ctx);
  await ctx.saveProgress();

  ctx.phase = "match";
  await matchRows(ctx);
  ctx.phase = "merge";
  mergeAll(ctx);
  await ctx.saveProgress();

  ctx.phase = "apply";
  await applyPulls(ctx);
  await pullFormResponses(ctx);
  await ctx.saveProgress();

  ctx.phase = "resumes";
  await pullResumes(ctx);
  await ctx.saveProgress();

  ctx.phase = "docs";
  await pullDocs(ctx);
  await syncJdDoc(ctx);
  await ctx.saveProgress();

  ctx.phase = "ai";
  if (ctx.aiEnabled) await runAi(ctx);
  await ctx.saveProgress();

  ctx.phase = "push";
  await ensureAtsColumns(ctx);
  if (!ctx.dryRun) await reloadApps(ctx);
  const plan = planPushes(ctx);
  await writePushes(ctx, plan);
  await ctx.saveProgress();

  ctx.phase = "snapshot";
  if (!ctx.dryRun) {
    await reloadApps(ctx);
    await commitSnapshots(ctx, snapshotEntries(ctx));
  }
}

/**
 * Sync one job with its tracker sheet and Drive folders. Resolves with the
 * SyncReport (HTTP 200 even with `errors[]`); throws typed errors for
 * preconditions and `SyncFailedError` when the run itself fails.
 */
export async function syncJob(jobId: string, opts: SyncOptions = {}): Promise<SyncReport> {
  const dryRun = opts.dryRun ?? false;
  const trigger = opts.trigger ?? "MANUAL";
  const clock = new Date();
  const started = Date.now();

  await requireConnected();
  const job = await loadJobInfo(jobId);
  await guardInProgress(jobId, clock);

  const run = await prisma.syncRun.create({ data: { jobId, dryRun, trigger, status: "RUNNING", startedAt: clock } });
  const report = emptySyncReport({ jobId, syncRunId: run.id, dryRun, trigger, startedAt: clock.toISOString() });
  await prisma.syncRun.update({ where: { id: run.id }, data: { report: JSON.stringify(report) } });
  const counter: ApiCounter = { calls: 0 };
  const ctx = createContext({ job, clock, dryRun, trigger, syncRunId: run.id, report, counter, aiEnabled: opts.aiEnabled ?? false });
  const log = { operation: "sync.job", jobId, syncRunId: run.id, dryRun, trigger };
  logger.info(log, "Sync started");

  try {
    await runWithApiCounter(counter, () => runPhases(ctx));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    ctx.report.errors.push({ phase: ctx.phase, message });
    ctx.report.finishedAt = new Date().toISOString();
    ctx.report.durationMs = Date.now() - started;
    ctx.report.apiCalls = counter.calls;
    await prisma.syncRun.update({
      where: { id: run.id },
      data: { status: "FAILED", finishedAt: new Date(), report: JSON.stringify(ctx.report) },
    });
    logger.error({ ...log, phase: ctx.phase, errorMessage: message, apiCalls: counter.calls }, "Sync failed");
    // Initial-read failures keep their own HTTP mapping (TAB_NOT_FOUND / GOOGLE_API_ERROR).
    if (ctx.phase === "read" || e instanceof TabNotFoundError) throw e;
    throw new SyncFailedError(ctx.report, e);
  }

  ctx.report.finishedAt = new Date().toISOString();
  ctx.report.durationMs = Date.now() - started;
  ctx.report.apiCalls = counter.calls;
  await prisma.syncRun.update({
    where: { id: run.id },
    data: { status: "COMPLETED", finishedAt: new Date(), report: JSON.stringify(ctx.report) },
  });
  logger.info(
    {
      ...log,
      durationMs: ctx.report.durationMs,
      apiCalls: ctx.report.apiCalls,
      pulledCreated: ctx.report.pulledCreated,
      pulledUpdated: ctx.report.pulledUpdated,
      pushed: ctx.report.pushed,
      conflicts: ctx.report.conflicts,
      archived: ctx.report.archived,
      errors: ctx.report.errors.length,
      aiParseCalls: ctx.aiCalls.parse,
      aiScoreCalls: ctx.aiCalls.score,
      aiFeedbackCalls: ctx.aiCalls.feedback,
    },
    "Sync completed"
  );
  return ctx.report;
}

// ─── syncAll ─────────────────────────────────────────────────────────────────

export type SkipReason = "NOT_SYNC_READY" | "SYNC_IN_PROGRESS" | "NOT_OPEN" | "NOT_FOUND";

export interface SyncAllOptions extends SyncOptions {
  jobIds?: string[];
}

export interface SyncAllResult {
  runs: SyncReport[];
  skippedJobs: { jobId: string; title: string; reason: SkipReason }[];
}

/** Every OPEN, sync-ready job (or the given ids), sequentially; failures do not stop the others. */
export async function syncAll(opts: SyncAllOptions = {}): Promise<SyncAllResult> {
  await requireConnected();
  const jobs = await prisma.job.findMany({
    where: opts.jobIds ? { id: { in: opts.jobIds } } : { status: "OPEN" },
    orderBy: { createdAt: "asc" },
  });
  const result: SyncAllResult = { runs: [], skippedJobs: [] };
  const found = new Set(jobs.map((j) => j.id));
  for (const id of opts.jobIds ?? []) {
    if (!found.has(id)) result.skippedJobs.push({ jobId: id, title: id, reason: "NOT_FOUND" });
  }
  for (const job of jobs) {
    if (job.status !== "OPEN") {
      result.skippedJobs.push({ jobId: job.id, title: job.title, reason: "NOT_OPEN" });
      continue;
    }
    if (!isSyncReady(job)) {
      result.skippedJobs.push({ jobId: job.id, title: job.title, reason: "NOT_SYNC_READY" });
      continue;
    }
    try {
      result.runs.push(await syncJob(job.id, { dryRun: opts.dryRun, trigger: opts.trigger, aiEnabled: opts.aiEnabled }));
    } catch (e) {
      if (e instanceof SyncInProgressError) {
        result.skippedJobs.push({ jobId: job.id, title: job.title, reason: "SYNC_IN_PROGRESS" });
      } else if (e instanceof SyncFailedError) {
        result.runs.push(e.report);
      } else if (e instanceof GoogleNotConnectedError) {
        throw e;
      } else {
        const latest = await prisma.syncRun.findFirst({ where: { jobId: job.id }, orderBy: { startedAt: "desc" } });
        const report = latest
          ? (JSON.parse(latest.report) as SyncReport)
          : emptySyncReport({ jobId: job.id, syncRunId: "", dryRun: opts.dryRun ?? false, trigger: opts.trigger ?? "MANUAL", startedAt: new Date().toISOString() });
        if (!report.errors.some((x) => x.message === (e instanceof Error ? e.message : String(e)))) {
          report.errors.push({ phase: "read", message: e instanceof Error ? e.message : String(e) });
        }
        result.runs.push(report);
      }
    }
  }
  return result;
}
