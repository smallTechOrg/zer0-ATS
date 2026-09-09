/**
 * Sync pull phases (spec/data.md → Lifecycle: Sync, steps 1–8): read the
 * tracker sheet and folders, match rows to applications by normalised email,
 * merge, apply pulls to the DB, pull form responses, link/download resumes,
 * link/parse docs and run AI for new material.
 *
 * The row-indexing and classification helpers are pure (plain data in) so the
 * planning logic is unit-testable without Prisma or Google.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { normaliseEmail } from "@/lib/email-normalise";
import { fullName, splitFullName } from "@/lib/names";
import { downloadFile, exportDocText, getFile, listChildren, MIME_DOC, type DriveFile } from "@/lib/google/drive";
import { getSpreadsheetMeta, readTabs } from "@/lib/google/sheets";
import { extractText } from "@/lib/extract/text";
import { parseResume } from "@/lib/ai/parse-resume";
import { scoreApplication } from "@/lib/ai/score-application";
import { AiFeedbackParseError, parseFeedbackDoc, type NormalisedFeedbackEntry } from "@/lib/ai/parse-feedback-doc";
import type { ArchivedReason, ExperienceLevel, FormAnswer, NotableProject, PipelineStage } from "@/types/prisma-json";
import { PIPELINE_STAGES } from "@/types/prisma-json";
import {
  atsCells,
  cellToPatch,
  collapseWs,
  FIELD_SPECS,
  findEmailColumn,
  findTimestampColumn,
  mergeSheetCells,
  resolveHeaders,
  sheetCells,
  specByKey,
  stageToCell,
  type AtsSide,
  type CellContext,
  type FieldSpec,
  type Patch,
  type Tab,
} from "./columns";
import { canSkipRow, hashRow, mergeRow, type MergeResult } from "./merge";
import { parseSheetDate } from "./dates";
import { matchResumeFile, unmatchedResumeFiles, type DriveFileLite } from "./resumes";
import { isAtsAuthoredFeedbackDoc, matchDocTitleToCandidate } from "./docs-match";
import { TabNotFoundError } from "./errors";
import {
  APP_INCLUDE,
  liveItems,
  newWorkItem,
  type AppRecord,
  type ReadData,
  type RowClass,
  type SheetRowRef,
  type SyncContext,
  type TabRead,
  type WorkItem,
} from "./context";
import { parseSnapshotValues } from "./snapshot";

type Tx = Prisma.TransactionClient;

const MASTER_SPECS = FIELD_SPECS.filter((s) => s.tab === "master");
const STATUS_SPECS = FIELD_SPECS.filter((s) => s.tab === "status");
const PROFILE_TRACKER_FIELDS = FIELD_SPECS.filter((s) => s.entity === "CandidateProfile" && s.field !== null).map(
  (s) => s.field as string
);
const PROFILE_LIST_FIELDS = new Set(["programmingLanguages", "frameworksTools", "skills", "certifications", "notableProjects"]);

function cellCtx(ctx: SyncContext): CellContext {
  return { timezone: ctx.job.timezone };
}

function toLite(f: DriveFile): DriveFileLite {
  return {
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    modifiedTime: f.modifiedTime ?? "1970-01-01T00:00:00.000Z",
    webViewLink: f.webViewLink ?? `https://drive.google.com/file/d/${f.id}/view`,
  };
}

function logCtx(ctx: SyncContext): Record<string, unknown> {
  return { operation: "sync.job", jobId: ctx.job.id, syncRunId: ctx.syncRunId, phase: ctx.phase };
}

// ─── Step 1: read ────────────────────────────────────────────────────────────

/**
 * meta → readTabs (ONE batchGet) → three folder listings → header resolution.
 * Missing mapped columns are reported once each (phase "match").
 */
export async function readSheet(ctx: SyncContext): Promise<ReadData> {
  const { job } = ctx;
  const meta = await getSpreadsheetMeta(job.trackerSheetId);
  const available = meta.tabs.map((t) => t.title);
  const wanted = [job.masterTabName, job.statusTabName, ...(job.responsesTabName ? [job.responsesTabName] : [])];
  for (const tab of wanted) {
    if (!available.includes(tab)) throw new TabNotFoundError(tab, available);
  }

  const tabs = await readTabs(job.trackerSheetId, wanted);
  const [resumes, subs, fbs] = await Promise.all([
    listChildren(job.resumesFolderId),
    listChildren(job.submissionsFolderId, { mimeType: MIME_DOC }),
    listChildren(job.feedbacksFolderId, { mimeType: MIME_DOC }),
  ]);

  const build = (title: string, tab: Tab): TabRead => {
    const data = tabs[title] ?? { headers: [], rows: [] };
    const m = meta.tabs.find((t) => t.title === title);
    const resolved = resolveHeaders(data.headers, tab);
    for (const key of resolved.missing) {
      const spec = specByKey(key);
      ctx.addError("match", `Column "${spec.header}" not found in tab "${title}" (field ${key} skipped)`);
    }
    return { title, sheetId: m?.sheetId ?? 0, columnCount: m?.columnCount ?? data.headers.length, ...data, resolved };
  };

  const master = build(job.masterTabName, "master");
  const status = build(job.statusTabName, "status");

  let responses: ReadData["responses"] = null;
  if (job.responsesTabName) {
    const data = tabs[job.responsesTabName] ?? { headers: [], rows: [] };
    const emailCol = findEmailColumn(data.headers);
    const timestampCol = findTimestampColumn(data.headers);
    if (emailCol < 0 || timestampCol < 0) {
      ctx.addError("match", `Responses tab "${job.responsesTabName}" lacks an email or Timestamp column; skipped`);
    } else {
      responses = { title: job.responsesTabName, headers: data.headers, rows: data.rows, emailCol, timestampCol };
    }
  }

  const data: ReadData = {
    master,
    status,
    responses,
    resumeFiles: resumes.filter((f) => f.mimeType !== "application/vnd.google-apps.folder").map(toLite),
    submissionDocs: subs.map(toLite),
    feedbackDocs: fbs.map(toLite),
  };
  ctx.report.detail.rows.master = master.rows.length;
  ctx.report.detail.rows.status = status.rows.length;
  ctx.report.detail.rows.responses = responses?.rows.length ?? 0;
  ctx.data = data;
  logger.info(
    { ...logCtx(ctx), rows: ctx.report.detail.rows, resumeFiles: data.resumeFiles.length, docs: subs.length + fbs.length },
    "Sheet and folders read"
  );
  return data;
}

// ─── Step 2: match (pure helpers + DB loader) ────────────────────────────────

export interface RowIndex {
  byEmail: Map<string, SheetRowRef>;
  /** Earlier rows superseded by a later row with the same email. */
  duplicates: { email: string; rowIndex: number }[];
  /** Rows without a usable email. */
  invalid: { rowIndex: number; raw: string }[];
}

/** Index data rows by normalised email; the LAST row with an email wins. */
export function indexRowsByEmail(rows: string[][], emailCol: number): RowIndex {
  const byEmail = new Map<string, SheetRowRef>();
  const duplicates: RowIndex["duplicates"] = [];
  const invalid: RowIndex["invalid"] = [];
  rows.forEach((cells, i) => {
    const index = i + 1;
    if (emailCol < 0) return;
    const raw = cells[emailCol] ?? "";
    const email = normaliseEmail(raw);
    if (!email || !email.includes("@")) {
      if (cells.some((c) => collapseWs(c) !== "")) invalid.push({ rowIndex: index, raw });
      return;
    }
    const prev = byEmail.get(email);
    if (prev) duplicates.push({ email, rowIndex: prev.index });
    byEmail.set(email, { index, cells });
  });
  return { byEmail, duplicates, invalid };
}

export interface AppLite {
  id: string;
  email: string;
  archived: boolean;
  snapshot: { masterRowIndex: number | null; statusRowIndex: number | null } | null;
}

export interface Classified {
  email: string;
  cls: RowClass;
  appId: string | null;
  masterRow: SheetRowRef | null;
  statusRow: SheetRowRef | null;
  archivedReason: ArchivedReason | null;
}

export interface ClassificationResult {
  items: Classified[];
  emailChanged: { rowIndex: number; oldEmail: string; newEmail: string }[];
  /** Status rows whose email matches neither a master row nor an application. */
  orphanStatusRows: { email: string; rowIndex: number }[];
}

/**
 * spec/data.md → "Row identity and lifecycle": classify every master email
 * (EXISTING / REAPPEARED / NEW) and every application without a master row
 * (ARCHIVE with ROW_DELETED / EMAIL_CHANGED, or APPEND).
 */
export function classifyRows(master: RowIndex, status: RowIndex, apps: AppLite[]): ClassificationResult {
  const appsByEmail = new Map(apps.map((a) => [a.email, a]));
  const items: Classified[] = [];
  const emailChanged: ClassificationResult["emailChanged"] = [];
  const masterEmailAt = new Map<number, string>();
  for (const [email, row] of master.byEmail) masterEmailAt.set(row.index, email);

  for (const [email, row] of master.byEmail) {
    const app = appsByEmail.get(email);
    const cls: RowClass = app ? (app.archived ? "REAPPEARED" : "EXISTING") : "NEW";
    items.push({
      email,
      cls,
      appId: app?.id ?? null,
      masterRow: row,
      statusRow: status.byEmail.get(email) ?? null,
      archivedReason: null,
    });
  }

  for (const app of apps) {
    if (master.byEmail.has(app.email) || app.archived) continue;
    const statusRow = status.byEmail.get(app.email) ?? null;
    const snap = app.snapshot;
    if (!snap) {
      // Never synced: a status-only row is still a row for this application.
      items.push({ email: app.email, cls: statusRow ? "EXISTING" : "APPEND", appId: app.id, masterRow: null, statusRow, archivedReason: null });
      continue;
    }
    if (snap.masterRowIndex === null && statusRow) {
      items.push({ email: app.email, cls: "EXISTING", appId: app.id, masterRow: null, statusRow, archivedReason: null });
      continue;
    }
    let reason: ArchivedReason = "ROW_DELETED";
    if (snap.masterRowIndex !== null) {
      const nowEmail = masterEmailAt.get(snap.masterRowIndex);
      if (nowEmail && !appsByEmail.has(nowEmail)) {
        reason = "EMAIL_CHANGED";
        emailChanged.push({ rowIndex: snap.masterRowIndex, oldEmail: app.email, newEmail: nowEmail });
      }
    }
    items.push({ email: app.email, cls: "ARCHIVE", appId: app.id, masterRow: null, statusRow, archivedReason: reason });
  }

  const orphanStatusRows: ClassificationResult["orphanStatusRows"] = [];
  for (const [email, row] of status.byEmail) {
    if (!master.byEmail.has(email) && !appsByEmail.has(email)) orphanStatusRows.push({ email, rowIndex: row.index });
  }
  return { items, emailChanged, orphanStatusRows };
}

export async function loadJobApplications(jobId: string): Promise<AppRecord[]> {
  return prisma.application.findMany({ where: { jobId }, include: APP_INCLUDE });
}

/** Step 2: build `ctx.items` from the read data and the job's applications. */
export async function matchRows(ctx: SyncContext): Promise<WorkItem[]> {
  const data = ctx.data;
  if (!data) throw new Error("matchRows: readSheet() has not run");
  const masterIdx = indexRowsByEmail(data.master.rows, data.master.resolved.byKey["master.email"] ?? -1);
  const statusIdx = indexRowsByEmail(data.status.rows, data.status.resolved.byKey["status.email"] ?? -1);

  for (const d of masterIdx.duplicates) {
    ctx.addError("match", `Duplicate email in master tab; last row wins`, { rowIndex: d.rowIndex, email: d.email });
  }
  for (const d of statusIdx.duplicates) {
    ctx.addError("match", `Duplicate email in status tab; last row wins`, { rowIndex: d.rowIndex, email: d.email });
  }
  for (const d of masterIdx.invalid) ctx.addError("match", `Master row has no valid email; skipped`, { rowIndex: d.rowIndex });
  ctx.report.detail.rows.duplicateEmails = masterIdx.duplicates.length + statusIdx.duplicates.length;

  const apps = await loadJobApplications(ctx.job.id);
  const byId = new Map(apps.map((a) => [a.id, a]));
  const lite: AppLite[] = apps.map((a) => ({
    id: a.id,
    email: normaliseEmail(a.candidate.email),
    archived: a.archivedAt !== null,
    snapshot: a.syncSnapshot
      ? { masterRowIndex: a.syncSnapshot.masterRowIndex, statusRowIndex: a.syncSnapshot.statusRowIndex }
      : null,
  }));
  const result = classifyRows(masterIdx, statusIdx, lite);
  ctx.report.emailChanged.push(...result.emailChanged);
  for (const o of result.orphanStatusRows) {
    ctx.addError("match", `Status row has no master row and no application; ignored`, { rowIndex: o.rowIndex, email: o.email });
  }

  ctx.items = result.items.map((c) => {
    const item = newWorkItem(c.email, c.cls, c.appId ? (byId.get(c.appId) ?? null) : null);
    item.masterRow = c.masterRow;
    item.statusRow = c.statusRow;
    item.archivedReason = c.archivedReason;
    return item;
  });
  const counts = ctx.items.reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.cls]: (acc[i.cls] ?? 0) + 1 }), {});
  logger.info({ ...logCtx(ctx), classes: counts }, "Rows matched to applications");
  return ctx.items;
}

// ─── Step 3: merge ───────────────────────────────────────────────────────────

function iso(d: Date | null): string | null {
  return d ? d.toISOString() : null;
}

function parseList(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseProjects(raw: string): NotableProject[] {
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    return v
      .filter((p): p is { name: string; description?: unknown; url?: unknown } => typeof p === "object" && p !== null && typeof (p as { name?: unknown }).name === "string")
      .map((p) => ({
        name: p.name,
        description: typeof p.description === "string" ? p.description : null,
        url: typeof p.url === "string" ? p.url : null,
      }));
  } catch {
    return [];
  }
}

/** Render an application's ATS side for `atsToCell` / `mergeRow`. */
export function buildAtsSide(app: AppRecord, ctx: SyncContext): AtsSide {
  const c = app.candidate;
  const p = c.profile;
  return {
    candidate: {
      firstName: c.firstName,
      lastName: c.lastName,
      email: c.email,
      phone: c.phone,
      linkedinUrl: c.linkedinUrl,
      githubUrl: c.githubUrl,
      location: c.location,
      resumeDriveFileId: c.resumeDriveFileId,
      priority: (c.priority as AtsSide["candidate"]["priority"]) ?? null,
      nextFollowUpDate: iso(c.nextFollowUpDate),
      recruiterNotes: c.recruiterNotes,
    },
    profile: p
      ? {
          currentEmployer: p.currentEmployer,
          currentTitle: p.currentTitle,
          totalExperienceYears: p.totalExperienceYears,
          relevantExperienceYears: p.relevantExperienceYears,
          experienceLevel: (p.experienceLevel as ExperienceLevel | null) ?? null,
          degree: p.degree,
          fieldOfStudy: p.fieldOfStudy,
          institution: p.institution,
          graduationYear: p.graduationYear,
          cgpa: p.cgpa,
          programmingLanguages: parseList(p.programmingLanguages),
          frameworksTools: parseList(p.frameworksTools),
          skills: parseList(p.skills),
          certifications: parseList(p.certifications),
          notableProjects: parseProjects(p.notableProjects),
        }
      : null,
    application: {
      id: app.id,
      stage: app.stage as PipelineStage,
      appliedAt: app.appliedAt.toISOString(),
      screeningSentAt: iso(app.screeningSentAt),
      interviewAt: iso(app.interviewAt),
      formFilledAt: iso(app.formFilledAt),
      hasFormResponse: app.formResponse !== null,
    },
    score: app.score
      ? {
          total: app.score.total,
          skillsScore: app.score.skillsScore,
          experienceScore: app.score.experienceScore,
          educationScore: app.score.educationScore,
          relevanceScore: app.score.relevanceScore,
        }
      : null,
    jobTitle: ctx.job.title,
    appUrl: ctx.job.appUrl,
    timezone: ctx.job.timezone,
    clock: ctx.clock.toISOString(),
  };
}

/** Normalised sheet cells of an item's master + status rows. */
export function itemSheetCells(item: WorkItem, ctx: SyncContext): {
  master: Record<string, string | undefined>;
  status: Record<string, string | undefined>;
  all: Record<string, string | undefined>;
} {
  const data = ctx.data;
  if (!data) throw new Error("readSheet() has not run");
  const cc = cellCtx(ctx);
  const master = item.masterRow ? sheetCells(FIELD_SPECS, data.master.resolved, item.masterRow.cells, "master", cc) : {};
  const status = item.statusRow ? sheetCells(FIELD_SPECS, data.status.resolved, item.statusRow.cells, "status", cc) : {};
  return { master, status, all: mergeSheetCells(master, status) };
}

/** Step 3: `mergeRow` per EXISTING/REAPPEARED/NEW item, with the row-level fast path. */
export function mergeAll(ctx: SyncContext): void {
  const cc = cellCtx(ctx);
  for (const item of ctx.items) {
    if (item.cls === "ARCHIVE" || item.cls === "APPEND") continue;
    const cells = itemSheetCells(item, ctx);
    item.masterHash = item.masterRow ? hashRow(FIELD_SPECS, "master", cells.master) : null;
    item.statusHash = item.statusRow ? hashRow(FIELD_SPECS, "status", cells.status) : null;

    const ats = item.app ? atsCells(FIELD_SPECS, buildAtsSide(item.app, ctx)) : {};
    const snapshot = item.app?.syncSnapshot ?? null;
    const snapValues = snapshot ? parseSnapshotValues(snapshot.values) : undefined;

    let base: Record<string, string> | undefined;
    if (item.cls === "EXISTING") base = snapValues;
    else if (item.cls === "REAPPEARED") base = ats; // every difference is a sheet-only change
    else base = undefined;

    if (item.cls === "EXISTING" && snapshot && snapValues) {
      const masterSkip = item.masterRow
        ? canSkipRow(FIELD_SPECS, "master", item.masterHash ?? "", snapshot.masterRowHash, ats, snapValues, cc)
        : snapshot.masterRowIndex === null;
      const statusSkip = item.statusRow
        ? canSkipRow(FIELD_SPECS, "status", item.statusHash ?? "", snapshot.statusRowHash, ats, snapValues, cc)
        : snapshot.statusRowIndex === null;
      if (masterSkip && statusSkip) {
        item.merge = null;
        item.baseValues = snapValues;
        continue;
      }
    }
    item.merge = mergeRow(FIELD_SPECS, base, ats, cells.all, cc);
    item.baseValues = snapValues;
    if (item.cls === "REAPPEARED") {
      logger.info({ ...logCtx(ctx), email: item.email, applicationId: item.app?.id }, "Archived application reappeared in the sheet; sheet values win");
    }
  }
  const merged = ctx.items.filter((i) => i.merge !== null).length;
  logger.info({ ...logCtx(ctx), merged, skipped: ctx.items.filter((i) => i.merge === null && i.cls === "EXISTING").length }, "Rows merged");
}

// ─── Step 4: apply ───────────────────────────────────────────────────────────

function stageIndex(stage: PipelineStage): number {
  return PIPELINE_STAGES.indexOf(stage);
}

interface StageSideEffects {
  screeningSentAt?: Date;
  formFilledAt?: Date;
  decidedAt?: Date;
  hiringDecision?: "HIRE" | "REJECT";
}

/** spec/data.md → "Stage pulls bypass the transition matrix": side effects of a pulled stage. */
export function stageSideEffects(
  app: { screeningSentAt: Date | null; formFilledAt: Date | null; decidedAt: Date | null; hiringDecision: string },
  to: PipelineStage,
  clock: Date,
  pulledScreeningSentAt: Date | null
): StageSideEffects {
  const out: StageSideEffects = {};
  const idx = stageIndex(to);
  if (idx >= stageIndex("SCREENING_SENT") && app.screeningSentAt === null) out.screeningSentAt = pulledScreeningSentAt ?? clock;
  if (idx >= stageIndex("FORM_FILLED") && app.formFilledAt === null) out.formFilledAt = clock;
  if (to === "HIRED" || to === "REJECTED") {
    if (app.decidedAt === null) out.decidedAt = clock;
    if (app.hiringDecision === "PENDING") out.hiringDecision = to === "HIRED" ? "HIRE" : "REJECT";
  }
  return out;
}

function toDate(v: unknown): Date | null {
  if (typeof v !== "string") return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function addEdited(raw: string, fields: string[]): string {
  const set = new Set(parseList(raw));
  for (const f of fields) set.add(f);
  return JSON.stringify([...set]);
}

export interface ApplyPatchesResult {
  profilePulled: boolean;
  stageChange: { from: PipelineStage; to: PipelineStage } | null;
  errors: string[];
}

/**
 * Apply typed `Patch`es to Candidate / CandidateProfile / Application inside
 * a transaction. `note` is the StageHistory note for stage changes. Patches
 * carrying `error` are skipped and returned in `errors`.
 */
export async function applyPatches(
  tx: Tx,
  app: AppRecord,
  patches: Patch[],
  opts: { clock: Date; note: string; onFormFilledFalseWithResponse?: () => void }
): Promise<ApplyPatchesResult> {
  const result: ApplyPatchesResult = { profilePulled: false, stageChange: null, errors: [] };
  const candidateData: Prisma.CandidateUpdateInput = {};
  const profileData: Record<string, unknown> = {};
  const profileFields: string[] = [];
  const appData: Prisma.ApplicationUpdateInput = {};
  let stagePatch: PipelineStage | null = null;
  let pulledScreeningSentAt: Date | null = null;
  let formFilled: boolean | null = null;

  for (const p of patches) {
    if (p.error) {
      result.errors.push(p.error);
      continue;
    }
    if (p.entity === "Candidate") {
      switch (p.field) {
        case "name": {
          const v = p.value as { firstName: string; lastName: string };
          if (v.firstName) {
            candidateData.firstName = v.firstName;
            candidateData.lastName = v.lastName;
          }
          break;
        }
        case "resumeDriveFileId": {
          const id = typeof p.value === "string" ? p.value : null;
          candidateData.resumeDriveFileId = id;
          if (id) candidateData.resumeUrl = `drive:${id}`;
          else if (app.candidate.resumeUrl?.startsWith("drive:")) candidateData.resumeUrl = null;
          break;
        }
        case "nextFollowUpDate":
          candidateData.nextFollowUpDate = toDate(p.value);
          break;
        case "phone":
        case "linkedinUrl":
        case "githubUrl":
        case "location":
        case "recruiterNotes":
        case "priority":
          candidateData[p.field] = (p.value as string | null) ?? null;
          break;
        default:
          break;
      }
    } else if (p.entity === "CandidateProfile") {
      const v = p.value;
      profileData[p.field] = PROFILE_LIST_FIELDS.has(p.field) ? JSON.stringify(v ?? []) : (v ?? null);
      profileFields.push(p.field);
      if (p.field === "degree" && p.extra && typeof p.extra.educationLevel === "string") {
        profileData.educationLevel = p.extra.educationLevel;
        profileFields.push("educationLevel");
      }
    } else if (p.entity === "Application") {
      switch (p.field) {
        case "stage":
          stagePatch = p.value as PipelineStage;
          break;
        case "appliedAt": {
          const d = toDate(p.value);
          if (d) appData.appliedAt = d;
          break;
        }
        case "screeningSentAt":
          pulledScreeningSentAt = toDate(p.value);
          appData.screeningSentAt = pulledScreeningSentAt;
          break;
        case "interviewAt":
          appData.interviewAt = toDate(p.value);
          break;
        case "formFilled":
          formFilled = p.value === true;
          break;
        default:
          break;
      }
    }
  }

  if (Object.keys(candidateData).length > 0) {
    await tx.candidate.update({ where: { id: app.candidateId }, data: candidateData });
  }
  if (profileFields.length > 0) {
    result.profilePulled = true;
    const existing = await tx.candidateProfile.findUnique({ where: { candidateId: app.candidateId } });
    if (existing) {
      await tx.candidateProfile.update({
        where: { candidateId: app.candidateId },
        data: { ...profileData, adminEditedFields: addEdited(existing.adminEditedFields, profileFields) },
      });
    } else {
      await tx.candidateProfile.create({
        data: {
          candidateId: app.candidateId,
          ...profileData,
          adminEditedFields: JSON.stringify([...new Set(profileFields)]),
        } as Prisma.CandidateProfileUncheckedCreateInput,
      });
    }
  }

  if (formFilled === true && app.formFilledAt === null && appData.formFilledAt === undefined) {
    appData.formFilledAt = opts.clock;
  } else if (formFilled === false && app.formResponse !== null) {
    opts.onFormFilledFalseWithResponse?.();
  }

  const from = app.stage as PipelineStage;
  if (stagePatch && stagePatch !== from) {
    const effects = stageSideEffects(
      { ...app, screeningSentAt: (appData.screeningSentAt as Date | null | undefined) ?? app.screeningSentAt },
      stagePatch,
      opts.clock,
      pulledScreeningSentAt
    );
    Object.assign(appData, { stage: stagePatch, ...effects });
    result.stageChange = { from, to: stagePatch };
  }

  if (Object.keys(appData).length > 0) {
    await tx.application.update({ where: { id: app.id }, data: appData });
  }
  if (result.stageChange) {
    await tx.stageHistory.create({
      data: { applicationId: app.id, fromStage: from, toStage: result.stageChange.to, note: opts.note, changedAt: opts.clock },
    });
  }
  return result;
}

function pullsToPatches(merge: MergeResult, ctx: SyncContext): { patches: Patch[]; byKey: Map<string, Patch> } {
  const cc = cellCtx(ctx);
  const patches: Patch[] = [];
  const byKey = new Map<string, Patch>();
  for (const pull of merge.pulls) {
    const patch = cellToPatch(pull.spec, pull.value, cc);
    if (!patch) continue;
    patches.push(patch);
    byKey.set(pull.key, patch);
  }
  return { patches, byKey };
}

function rowNote(item: WorkItem): string {
  const n = item.masterRow?.index ?? item.statusRow?.index ?? 0;
  return `Synced from Drive (row ${n})`;
}

function candidateNameFor(item: WorkItem, byKey: Map<string, Patch>): { firstName: string; lastName: string } {
  const name = byKey.get("master.name");
  if (name && !name.error) {
    const v = name.value as { firstName: string; lastName: string };
    if (v.firstName) return v;
  }
  if (item.app) return { firstName: item.app.candidate.firstName, lastName: item.app.candidate.lastName };
  return splitFullName(item.email.split("@")[0]?.replace(/[._-]+/g, " ") ?? item.email);
}

async function createFromRow(item: WorkItem, ctx: SyncContext, patches: Patch[], byKey: Map<string, Patch>): Promise<AppRecord> {
  const name = candidateNameFor(item, byKey);
  const stagePatch = byKey.get("status.stage");
  const stage: PipelineStage = stagePatch && !stagePatch.error ? (stagePatch.value as PipelineStage) : "NEW";
  const appliedAt =
    toDate(byKey.get("status.appliedDate")?.value) ?? toDate(byKey.get("master.date")?.value) ?? ctx.clock;
  const note = rowNote(item);

  const id = await prisma.$transaction(async (tx) => {
    const candidate =
      (await tx.candidate.findUnique({ where: { email: item.email } })) ??
      (await tx.candidate.create({ data: { email: item.email, firstName: name.firstName, lastName: name.lastName } }));
    const created = await tx.application.create({
      data: { candidateId: candidate.id, jobId: ctx.job.id, stage: "NEW", appliedAt },
    });
    const app = (await tx.application.findUniqueOrThrow({ where: { id: created.id }, include: APP_INCLUDE })) as AppRecord;
    const rest = patches.filter((p) => !(p.entity === "Application" && (p.field === "stage" || p.field === "appliedAt")));
    const applied = await applyPatches(tx, app, rest, { clock: ctx.clock, note });
    for (const e of applied.errors) ctx.addError("apply", e, { rowIndex: item.masterRow?.index, email: item.email });
    const pulledScreening = toDate(byKey.get("status.screeningSentDate")?.value);
    const fresh = await tx.application.findUniqueOrThrow({ where: { id: app.id } });
    const effects = stageSideEffects(fresh, stage, ctx.clock, pulledScreening);
    await tx.application.update({ where: { id: app.id }, data: { stage, ...effects } });
    await tx.stageHistory.create({ data: { applicationId: app.id, fromStage: null, toStage: stage, note, changedAt: ctx.clock } });
    if (applied.profilePulled) item.flags.profilePulled = true;
    return app.id;
  });
  ctx.report.detail.stageChanges.push({ applicationId: id, email: item.email, from: "", to: stage, direction: "pull" });
  return (await prisma.application.findUniqueOrThrow({ where: { id }, include: APP_INCLUDE })) as AppRecord;
}

function recordConflicts(item: WorkItem, ctx: SyncContext, byKey: Map<string, Patch>): Prisma.SyncConflictCreateManyInput[] {
  const merge = item.merge;
  if (!merge) return [];
  const name = candidateNameFor(item, byKey);
  const rows: Prisma.SyncConflictCreateManyInput[] = [];
  for (const c of merge.conflicts) {
    ctx.report.conflictList.push({
      applicationId: item.app?.id ?? null,
      candidateId: item.app?.candidateId ?? null,
      candidateName: fullName(name.firstName, name.lastName),
      email: item.email,
      entity: c.spec.entity ?? "Application",
      field: c.spec.field ?? c.key,
      sheetColumn: c.spec.header,
      atsValue: c.atsValue,
      sheetValue: c.sheetValue,
    });
    rows.push({
      syncRunId: ctx.syncRunId,
      applicationId: item.app?.id ?? null,
      candidateId: item.app?.candidateId ?? null,
      entity: c.spec.entity ?? "Application",
      field: c.spec.field ?? c.key,
      sheetColumn: c.spec.header,
      atsValue: c.atsValue,
      sheetValue: c.sheetValue,
      resolvedAt: ctx.clock,
    });
  }
  ctx.report.conflicts = ctx.report.conflictList.length;
  return rows;
}

function checkPosition(item: WorkItem, ctx: SyncContext): void {
  const cells = itemSheetCells(item, ctx);
  const pos = cells.master["master.position"];
  if (pos && collapseWs(pos).toLowerCase() !== collapseWs(ctx.job.title).toLowerCase()) {
    ctx.addError("merge", `Position "${pos}" does not match job title "${ctx.job.title}" (row still synced)`, {
      rowIndex: item.masterRow?.index,
      email: item.email,
    });
  }
}

/** Step 4: apply pulls, conflicts, archive/unarchive. Skipped entirely in dry runs (counts only). */
export async function applyPulls(ctx: SyncContext): Promise<void> {
  for (const item of ctx.items) {
    if (item.cls === "ARCHIVE") {
      await archiveItem(item, ctx);
      continue;
    }
    if (item.cls === "APPEND" || !item.merge) continue;
    checkPosition(item, ctx);
    const { patches, byKey } = pullsToPatches(item.merge, ctx);
    for (const p of patches) {
      if (p.error) {
        const key = [...byKey.entries()].find(([, v]) => v === p)?.[0];
        if (key) item.erroredKeys.add(key);
      }
    }
    if (item.merge.pulls.length > 0) item.flags.pulled = true;
    if (item.merge.pulls.some((p) => p.spec.entity === "CandidateProfile")) item.flags.profilePulled = true;
    if (item.merge.pulls.some((p) => p.key === "master.resumeLink")) item.flags.resumeChanged = true;
    const conflictRows = recordConflicts(item, ctx, byKey);

    if (item.cls === "NEW") ctx.report.pulledCreated += 1;
    else if (item.merge.pulls.length > 0) ctx.report.pulledUpdated += 1;

    if (ctx.dryRun) {
      const stage = byKey.get("status.stage");
      if (item.cls === "NEW" && stage && !stage.error) {
        ctx.report.detail.stageChanges.push({ applicationId: "", email: item.email, from: "", to: String(stage.value), direction: "pull" });
      }
      for (const p of patches) if (p.error) ctx.addError("apply", p.error, { rowIndex: item.masterRow?.index, email: item.email });
      continue;
    }

    if (item.cls === "NEW") {
      item.app = await createFromRow(item, ctx, patches, byKey);
    } else if (item.app) {
      const app = item.app;
      const note = rowNote(item);
      const applied = await prisma.$transaction(async (tx) => {
        if (item.cls === "REAPPEARED") {
          await tx.application.update({ where: { id: app.id }, data: { archivedAt: null, archivedReason: null } });
        }
        return applyPatches(tx, app, patches, {
          clock: ctx.clock,
          note,
          onFormFilledFalseWithResponse: () =>
            ctx.addError("merge", "Sheet says Screening Form Filled = No but the ATS has a form response; ATS value kept", {
              rowIndex: item.statusRow?.index,
              email: item.email,
            }),
        });
      });
      for (const e of applied.errors) ctx.addError("apply", e, { rowIndex: item.masterRow?.index, email: item.email });
      if (applied.stageChange) {
        ctx.report.detail.stageChanges.push({ applicationId: app.id, email: item.email, ...applied.stageChange, direction: "pull" });
      }
      item.app = (await prisma.application.findUniqueOrThrow({ where: { id: app.id }, include: APP_INCLUDE })) as AppRecord;
    }
    if (conflictRows.length > 0) {
      const withIds = conflictRows.map((r) => ({ ...r, applicationId: item.app?.id ?? null, candidateId: item.app?.candidateId ?? null }));
      await prisma.syncConflict.createMany({ data: withIds });
      for (const c of ctx.report.conflictList) {
        if (c.email === item.email && c.applicationId === null) {
          c.applicationId = item.app?.id ?? null;
          c.candidateId = item.app?.candidateId ?? null;
        }
      }
    }
  }
  logger.info(
    { ...logCtx(ctx), pulledCreated: ctx.report.pulledCreated, pulledUpdated: ctx.report.pulledUpdated, conflicts: ctx.report.conflicts, archived: ctx.report.archived },
    "Pulls applied"
  );
}

async function archiveItem(item: WorkItem, ctx: SyncContext): Promise<void> {
  const app = item.app;
  if (!app || app.archivedAt !== null) return;
  const reason: ArchivedReason = item.archivedReason ?? "ROW_DELETED";
  ctx.report.archivedList.push({
    applicationId: app.id,
    email: item.email,
    reason: reason === "EMAIL_CHANGED" ? "EMAIL_CHANGED" : "ROW_DELETED",
    lastRowIndex: app.syncSnapshot?.masterRowIndex ?? null,
  });
  ctx.report.archived = ctx.report.archivedList.length;
  if (ctx.dryRun) return;
  await prisma.application.update({ where: { id: app.id }, data: { archivedAt: ctx.clock, archivedReason: reason } });
  logger.info({ ...logCtx(ctx), applicationId: app.id, email: item.email, reason }, "Application archived (row gone)");
}

/** Reload every item's application from the DB (after writes by an earlier phase). */
export async function reloadApps(ctx: SyncContext): Promise<void> {
  const ids = ctx.items.map((i) => i.app?.id).filter((id): id is string => typeof id === "string");
  if (ids.length === 0) return;
  const apps = await prisma.application.findMany({ where: { id: { in: ids } }, include: APP_INCLUDE });
  const byId = new Map(apps.map((a) => [a.id, a]));
  for (const item of ctx.items) {
    if (item.app) item.app = byId.get(item.app.id) ?? item.app;
  }
}

// ─── Step 5: form responses ──────────────────────────────────────────────────

interface ResponseRow {
  rowIndex: number;
  email: string;
  submittedAt: Date;
  answers: FormAnswer[];
}

/** Latest Timestamp per email (pure). Rows without a parseable timestamp are returned in `invalid`. */
export function latestResponsesByEmail(
  rows: string[][],
  headers: string[],
  emailCol: number,
  timestampCol: number,
  timezone: string
): { byEmail: Map<string, ResponseRow>; invalid: number[] } {
  const byEmail = new Map<string, ResponseRow>();
  const invalid: number[] = [];
  rows.forEach((cells, i) => {
    const rowIndex = i + 1;
    const email = normaliseEmail(cells[emailCol] ?? "");
    if (!email) return;
    const ts = parseSheetDate(cells[timestampCol] ?? "", timezone);
    if (!ts) {
      invalid.push(rowIndex);
      return;
    }
    const answers: FormAnswer[] = [];
    headers.forEach((h, col) => {
      if (col === emailCol || col === timestampCol || collapseWs(h) === "") return;
      answers.push({ question: h, answer: cells[col] ?? "" });
    });
    const prev = byEmail.get(email);
    if (!prev || ts.getTime() > prev.submittedAt.getTime()) byEmail.set(email, { rowIndex, email, submittedAt: ts, answers });
  });
  return { byEmail, invalid };
}

/** Step 5: pull the responses tab (never written). */
export async function pullFormResponses(ctx: SyncContext): Promise<void> {
  const resp = ctx.data?.responses;
  if (!resp) {
    if (!ctx.job.responsesTabName) logger.info({ ...logCtx(ctx) }, "No responses tab configured; phase skipped");
    return;
  }
  const { byEmail, invalid } = latestResponsesByEmail(resp.rows, resp.headers, resp.emailCol, resp.timestampCol, ctx.job.timezone);
  for (const rowIndex of invalid) ctx.addError("apply", "Response row has no parseable Timestamp; skipped", { rowIndex });
  const itemsByEmail = new Map(ctx.items.filter((i) => i.cls !== "ARCHIVE").map((i) => [i.email, i]));
  const counts = ctx.report.detail.formResponses;

  for (const [email, row] of byEmail) {
    const item = itemsByEmail.get(email);
    if (!item) {
      ctx.report.unmatchedFormRows.push({ rowIndex: row.rowIndex, email });
      continue;
    }
    const app = item.app;
    const existing = app?.formResponse ?? null;
    if (existing && existing.submittedAt.getTime() >= row.submittedAt.getTime()) {
      counts.unchanged += 1;
      continue;
    }
    if (existing) counts.updated += 1;
    else counts.created += 1;
    item.flags.formChanged = true;
    if (ctx.dryRun || !app) continue;

    const data = {
      source: "GOOGLE_FORM",
      answers: JSON.stringify(row.answers),
      respondentEmail: email,
      sheetRowIndex: row.rowIndex,
      submittedAt: row.submittedAt,
    };
    const bumpedToFormFilled = app.stage === "SCREENING_SENT";
    await prisma.$transaction(async (tx) => {
      await tx.formResponse.upsert({
        where: { applicationId: app.id },
        create: { applicationId: app.id, ...data },
        update: data,
      });
      const appData: Prisma.ApplicationUpdateInput = {};
      if (app.formFilledAt === null) appData.formFilledAt = row.submittedAt;
      if (bumpedToFormFilled) {
        appData.stage = "FORM_FILLED";
        await tx.stageHistory.create({
          data: { applicationId: app.id, fromStage: "SCREENING_SENT", toStage: "FORM_FILLED", note: "Form response synced", changedAt: ctx.clock },
        });
        ctx.report.detail.stageChanges.push({ applicationId: app.id, email, from: "SCREENING_SENT", to: "FORM_FILLED", direction: "pull" });
      }
      if (Object.keys(appData).length > 0) await tx.application.update({ where: { id: app.id }, data: appData });
    });
    // This bump happens after mergeAll() already fixed status.stage's snapshot
    // base for this run. Without correcting it here too, the next sync's
    // 3-way merge sees the sheet's literal (unchanged) Status text as having
    // "changed" relative to a base that never reflected this bump, and pulls
    // the stage straight back down — an infinite bump/revert oscillation.
    if (bumpedToFormFilled) {
      const cell = stageToCell("FORM_FILLED");
      if (item.merge) item.merge.nextValues["status.stage"] = cell;
      item.baseValues = { ...(item.baseValues ?? {}), "status.stage": cell };
    }
  }
  if (!ctx.dryRun) await reloadApps(ctx);
  logger.info({ ...logCtx(ctx), ...counts, unmatched: ctx.report.unmatchedFormRows.length }, "Form responses pulled");
}

// ─── Step 6: resumes ─────────────────────────────────────────────────────────

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function resumeText(file: DriveFileLite): Promise<string> {
  if (file.mimeType === MIME_DOC) return exportDocText(file.id);
  const buffer = await downloadFile(file.id);
  const mime = file.mimeType === "application/pdf" || file.mimeType === DOCX_MIME ? file.mimeType : /\.docx$/i.test(file.name) ? DOCX_MIME : "application/pdf";
  return extractText(buffer, mime);
}

/** Step 6: link and download resumes for applications lacking text (or whose link changed). */
export async function pullResumes(ctx: SyncContext): Promise<void> {
  const data = ctx.data;
  if (!data) return;
  const counts = ctx.report.detail.resumes;
  const linkCol = data.master.resolved.byKey["master.resumeLink"];
  const live = liveItems(ctx);

  for (const item of live) {
    const app = item.app;
    if (!app) continue;
    const c = app.candidate;
    const need = !c.rawResumeText || item.flags.resumeChanged;
    if (!need) continue;
    const linkCell = linkCol !== undefined && item.masterRow ? item.masterRow.cells[linkCol] : undefined;
    const match = matchResumeFile(data.resumeFiles, c, linkCell);
    if (!match) continue;
    counts.duplicatesSkipped += match.duplicatesSkipped;
    const relink = match.fileId !== c.resumeDriveFileId;
    if (relink) counts.linked += 1;
    if (ctx.dryRun) {
      counts.downloaded += 1;
      continue;
    }
    try {
      if (relink) {
        await prisma.candidate.update({
          where: { id: c.id },
          data: { resumeDriveFileId: match.fileId, resumeUrl: `drive:${match.fileId}` },
        });
        item.flags.resumeChanged = true;
      }
      const file = match.file ?? toLite(await getFile(match.fileId));
      const text = (await resumeText(file)).trim();
      if (!text) throw new Error("extracted text is empty");
      await prisma.candidate.update({ where: { id: c.id }, data: { rawResumeText: text } });
      counts.downloaded += 1;
    } catch (e) {
      ctx.addError("resumes", `Resume download failed: ${e instanceof Error ? e.message : String(e)}`, {
        fileId: match.fileId,
        email: item.email,
        rowIndex: item.masterRow?.index,
      });
    }
  }

  const candidates = live.map((i) => i.app).filter((a): a is AppRecord => a !== null).map((a) => ({ id: a.id, firstName: a.candidate.firstName, lastName: a.candidate.lastName }));
  for (const f of unmatchedResumeFiles(data.resumeFiles, candidates)) {
    ctx.report.unmatchedDocs.push({ folder: "resumes", fileId: f.id, title: f.name, webViewLink: f.webViewLink });
  }
  if (!ctx.dryRun) await reloadApps(ctx);
  logger.info({ ...logCtx(ctx), ...counts }, "Resumes pulled");
}

// ─── Step 7: docs ────────────────────────────────────────────────────────────

function isNewer(modifiedTime: string, parsedAt: Date | null): boolean {
  if (!parsedAt) return true;
  return new Date(modifiedTime).getTime() > parsedAt.getTime();
}

async function upsertFeedbackRows(app: AppRecord, feedbacks: NormalisedFeedbackEntry[], clock: Date): Promise<number> {
  const existing = await prisma.interviewFeedback.findMany({ where: { applicationId: app.id } });
  let n = 0;
  for (const f of feedbacks) {
    const match = existing.find((e) => e.interviewerName.trim().toLowerCase() === f.interviewerName.trim().toLowerCase());
    if (match && match.source === "ATS") continue;
    const data = { rating: f.rating, criteriaScores: JSON.stringify(f.criteriaScores), notes: f.notes, source: "DRIVE_IMPORT" };
    if (match) await prisma.interviewFeedback.update({ where: { id: match.id }, data });
    else {
      await prisma.interviewFeedback.create({
        data: { applicationId: app.id, interviewerName: f.interviewerName, submittedAt: clock, ...data },
      });
    }
    n += 1;
  }
  return n;
}

async function parseFeedbackForItem(item: WorkItem, doc: DriveFileLite, ctx: SyncContext): Promise<void> {
  const app = item.app;
  if (!app) return;
  const counts = ctx.report.detail.docs;
  const text = await exportDocText(doc.id);
  const modified = new Date(doc.modifiedTime);
  if (isAtsAuthoredFeedbackDoc(text)) {
    counts.skippedAtsAuthored += 1;
    if (!ctx.dryRun) await prisma.application.update({ where: { id: app.id }, data: { feedbackDocParsedModifiedTime: modified } });
    return;
  }
  counts.feedbackDocsParsed += 1;
  if (ctx.dryRun) return;
  if (!ctx.aiEnabled) {
    ctx.addError("docs", "AI is disabled for this sync; feedback doc parsing skipped", { fileId: doc.id, email: item.email });
    return;
  }

  ctx.aiCalls.feedback += 1;
  let parsed: Awaited<ReturnType<typeof parseFeedbackDoc>>;
  try {
    parsed = await parseFeedbackDoc(text, {
      candidateName: fullName(app.candidate.firstName, app.candidate.lastName),
      jobTitle: ctx.job.title,
      fileId: doc.id,
      syncRunId: ctx.syncRunId,
      jobId: ctx.job.id,
    });
  } catch (e) {
    if (e instanceof AiFeedbackParseError) {
      ctx.addError("docs", `Feedback doc parse failed (will retry): ${e.message}`, { fileId: doc.id, email: item.email });
      return;
    }
    throw e;
  }
  if (!parsed) {
    ctx.addError("docs", "Feedback doc could not be parsed into feedback rows", { fileId: doc.id, email: item.email });
    await prisma.application.update({ where: { id: app.id }, data: { feedbackDocParsedModifiedTime: modified } });
    return;
  }
  for (const w of parsed.warnings) ctx.addError("docs", w, { fileId: doc.id, email: item.email });
  counts.feedbackRowsParsed += await upsertFeedbackRows(app, parsed.feedbacks, ctx.clock);
  const appData: Prisma.ApplicationUpdateInput = { feedbackDocParsedModifiedTime: modified };
  if (parsed.hiringDecision && app.hiringDecision === "PENDING") {
    appData.hiringDecision = parsed.hiringDecision;
    appData.hiringDecisionNotes = parsed.decisionNotes ?? app.hiringDecisionNotes;
    if (app.decidedAt === null) appData.decidedAt = ctx.clock;
  }
  await prisma.application.update({ where: { id: app.id }, data: appData });
}

const JD_DESCRIPTION_MAX = 8000;

/** Step 7a: re-export the JD doc text into Job.description when it has changed. */
export async function syncJdDoc(ctx: SyncContext): Promise<void> {
  if (ctx.dryRun) return;
  const job = await prisma.job.findUnique({ where: { id: ctx.job.id }, select: { jdDocId: true, description: true } });
  if (!job?.jdDocId) return;
  try {
    const text = (await exportDocText(job.jdDocId)).trim().slice(0, JD_DESCRIPTION_MAX);
    if (text && text !== (job.description ?? "")) {
      await prisma.job.update({ where: { id: ctx.job.id }, data: { description: text } });
      logger.info({ operation: "sync.job", jobId: ctx.job.id, syncRunId: ctx.syncRunId, phase: "docs" }, "JD doc re-synced");
    }
  } catch (e) {
    ctx.addError("docs", `Could not read the JD doc: ${e instanceof Error ? e.message : String(e)}`, { fileId: job.jdDocId });
  }
}

/** Step 7: link submission/feedback docs; parse changed feedback docs. */
export async function pullDocs(ctx: SyncContext): Promise<void> {
  const data = ctx.data;
  if (!data) return;
  const counts = ctx.report.detail.docs;
  const live = liveItems(ctx);
  const byAppId = new Map(live.map((i) => [i.app?.id ?? "", i]));
  const candidates = live
    .map((i) => i.app)
    .filter((a): a is AppRecord => a !== null)
    .map((a) => ({ id: a.id, firstName: a.candidate.firstName, lastName: a.candidate.lastName }));

  const resolve = (doc: DriveFileLite, folder: "submissions" | "feedbacks"): WorkItem | null => {
    const m = matchDocTitleToCandidate(doc.name, candidates);
    if (m === null || m === "ambiguous") {
      ctx.report.unmatchedDocs.push({ folder, fileId: doc.id, title: doc.name, webViewLink: doc.webViewLink });
      return null;
    }
    return byAppId.get(m.id) ?? null;
  };

  for (const doc of data.submissionDocs) {
    const item = resolve(doc, "submissions");
    if (!item?.app) continue;
    counts.submissionsLinked += 1;
    if (!ctx.dryRun && item.app.submissionDocId !== doc.id) {
      await prisma.application.update({ where: { id: item.app.id }, data: { submissionDocId: doc.id } });
    }
  }

  for (const doc of data.feedbackDocs) {
    const item = resolve(doc, "feedbacks");
    if (!item?.app) continue;
    counts.feedbacksLinked += 1;
    if (!ctx.dryRun && item.app.feedbackDocId !== doc.id) {
      await prisma.application.update({ where: { id: item.app.id }, data: { feedbackDocId: doc.id } });
    }
    if (!isNewer(doc.modifiedTime, item.app.feedbackDocParsedModifiedTime)) {
      counts.skippedUnchanged += 1;
      continue;
    }
    try {
      await parseFeedbackForItem(item, doc, ctx);
    } catch (e) {
      ctx.addError("docs", `Feedback doc read failed: ${e instanceof Error ? e.message : String(e)}`, { fileId: doc.id, email: item.email });
    }
  }
  if (!ctx.dryRun) await reloadApps(ctx);
  logger.info({ ...logCtx(ctx), ...counts, aiFeedbackCalls: ctx.aiCalls.feedback }, "Docs linked and parsed");
}

// ─── Step 8: AI ──────────────────────────────────────────────────────────────

function profileTrackerColumnsEmpty(p: NonNullable<AppRecord["candidate"]["profile"]>): boolean {
  const rec = p as unknown as Record<string, unknown>;
  const edited = new Set(parseList(p.adminEditedFields));
  for (const f of PROFILE_TRACKER_FIELDS) {
    if (edited.has(f)) return false;
    const v = rec[f];
    if (v === null || v === undefined) continue;
    if (typeof v === "number") {
      if (v !== 0) return false;
    } else if (typeof v === "string") {
      if (PROFILE_LIST_FIELDS.has(f) ? parseList(v).length > 0 || (v.trim() !== "[]" && v.trim() !== "") : v.trim() !== "") return false;
    }
  }
  return true;
}

/** spec/agent.md → "When AI runs during a sync": parse rule. */
export function shouldParse(app: AppRecord): boolean {
  const c = app.candidate;
  if (!c.rawResumeText) return false;
  if (!c.profile) return true;
  return profileTrackerColumnsEmpty(c.profile);
}

/** spec/agent.md → score rule (given the run's flags). */
export function shouldScore(app: AppRecord, flags: WorkItem["flags"]): boolean {
  if (!app.candidate.profile) return false;
  return app.score === null || flags.parsed || flags.profilePulled || flags.formChanged;
}

/** Step 8: parse resumes and score applications for new material. */
export async function runAi(ctx: SyncContext): Promise<void> {
  const counts = ctx.report.detail.resumes;
  for (const item of liveItems(ctx)) {
    const app = item.app;
    if (!app) continue;
    if (shouldParse(app)) {
      counts.parsed += 1;
      if (!ctx.dryRun) {
        ctx.aiCalls.parse += 1;
        try {
          await parseResume(app.candidateId, { jobTitle: ctx.job.title });
          item.flags.parsed = true;
        } catch (e) {
          ctx.addError("ai", `Resume parse failed: ${e instanceof Error ? e.message : String(e)}`, { email: item.email });
        }
      }
    }
  }
  if (!ctx.dryRun) await reloadApps(ctx);

  for (const item of liveItems(ctx)) {
    const app = item.app;
    if (!app) continue;
    const wouldHaveProfile = app.candidate.profile !== null || (ctx.dryRun && shouldParse(app));
    if (!wouldHaveProfile) continue;
    const scoreNeeded = ctx.dryRun
      ? app.score === null || shouldParse(app) || item.flags.profilePulled || item.flags.formChanged
      : shouldScore(app, item.flags);
    if (!scoreNeeded) continue;
    counts.scored += 1;
    if (item.flags.formChanged) ctx.report.detail.formResponses.rescored += 1;
    if (ctx.dryRun) continue;
    ctx.aiCalls.score += 1;
    try {
      await scoreApplication(app.id, app.formResponse !== null);
      item.flags.scored = true;
    } catch (e) {
      ctx.addError("ai", `Scoring failed: ${e instanceof Error ? e.message : String(e)}`, { email: item.email });
    }
  }
  if (!ctx.dryRun) await reloadApps(ctx);
  logger.info(
    { ...logCtx(ctx), parsed: counts.parsed, scored: counts.scored, aiParseCalls: ctx.aiCalls.parse, aiScoreCalls: ctx.aiCalls.score },
    "AI phase complete"
  );
}

export { MASTER_SPECS, STATUS_SPECS };
export type { FieldSpec };
