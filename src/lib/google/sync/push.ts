/**
 * Sync push phase (spec/data.md → Lifecycle: Sync, step 9; architecture.md →
 * "Sheet write discipline"): plan the cells/rows to write, append the ATS
 * columns when absent, and write everything in ONE batchUpdate plus ONE append
 * per tab. The planning helpers are pure so they can be unit-tested.
 */
import { logger } from "@/lib/logger";
import { webViewLinkFor } from "@/lib/google/drive";
import { appendHeaderColumns, appendRows, batchWriteCells, type CellWrite } from "@/lib/google/sheets";
import {
  ATS_COLUMNS,
  atsCells,
  cellsEqual,
  collapseWs,
  FIELD_SPECS,
  type CellContext,
  type FieldSpec,
  type ResolvedHeaders,
  type Tab,
} from "./columns";
import { hashRow } from "./merge";
import { buildAtsSide, itemSheetCells } from "./pull";
import { colIndexToSheetCol, dataRowToSheetRow, type SyncContext, type WorkItem } from "./context";

const ATS_COLUMN_KEYS: Record<(typeof ATS_COLUMNS)[number], string> = {
  "AI Score": "master.aiScore",
  "AI Score Breakdown": "master.aiScoreBreakdown",
  "ATS Link": "master.atsLink",
  "Last Synced": "master.lastSynced",
};

const ATS_COLUMN_KINDS = new Set<FieldSpec["kind"]>(["aiScore", "aiBreakdown", "atsLink", "lastSynced"]);

export interface PlannedCell {
  tab: Tab;
  /** 1-based data-row index. */
  rowIndex: number;
  key: string;
  /** Snapshot (normalised) form of the value. */
  value: string;
  /** The string actually written (e.g. a webViewLink for Resume Link). */
  cellText: string;
}

export interface PushPlan {
  cells: PlannedCell[];
  appendMaster: { item: WorkItem; row: string[] }[];
  appendStatus: { item: WorkItem; row: string[] }[];
}

// ─── Pure helpers ────────────────────────────────────────────────────────────

export type AtsColumnName = (typeof ATS_COLUMNS)[number];

/** ATS column headers absent from the master header row, in `ATS_COLUMNS` order. */
export function planAtsColumns(resolved: ResolvedHeaders): AtsColumnName[] {
  return ATS_COLUMNS.filter((h) => resolved.byKey[ATS_COLUMN_KEYS[h]] === undefined);
}

/** Cell text for a field key in `toSheet` form (Resume Link → webViewLink). */
export function cellTextFor(spec: FieldSpec, value: string): string {
  if (spec.kind === "resumeLink" && value !== "") return webViewLinkFor(value, "file");
  return value;
}

/**
 * Build a full row for `values.append`: every mapped column of `tab` filled
 * from `cells` (key columns included, Position = job title via atsToCell),
 * unmapped columns blank, width = header count.
 */
export function buildAppendRow(headers: string[], resolved: ResolvedHeaders, tab: Tab, cells: Record<string, string>): string[] {
  const row: string[] = new Array<string>(headers.length).fill("");
  for (const spec of FIELD_SPECS) {
    if (spec.tab !== tab || spec.direction === "ignore") continue;
    const idx = resolved.byKey[spec.key];
    if (idx === undefined || idx >= row.length) continue;
    row[idx] = cellTextFor(spec, cells[spec.key] ?? "");
  }
  return row;
}

/** Last non-empty header index + 1 (the count `appendHeaderColumns` expects). */
export function existingHeaderCount(headers: string[]): number {
  let n = headers.length;
  while (n > 0 && collapseWs(headers[n - 1] ?? "") === "") n -= 1;
  return n;
}

export interface RefreshInput {
  fresh: Record<string, string>;
  next: Record<string, string>;
  sheet: Record<string, string | undefined>;
  erroredKeys: Set<string>;
  scored: boolean;
  hasMasterRow: boolean;
  hasStatusRow: boolean;
  mergePushKeys: Set<string>;
  ctx: CellContext;
}

/**
 * Decide which cells a matched row needs beyond the step-3 pushes: AI columns
 * (scored this run or blank), ATS Link (blank), and any field whose ATS value
 * changed during this run (form response, stage, resume link, parsed profile).
 * Last Synced is added by the caller once it knows the row was touched.
 */
export function refreshPushes(input: RefreshInput): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  for (const spec of FIELD_SPECS) {
    if (spec.direction === "key" || spec.direction === "ignore" || spec.direction === "pull") continue;
    if (spec.kind === "lastSynced") continue;
    // Drive is the source of truth for existing rows: only the ATS-computed
    // append columns (AI Score / breakdown / ATS Link) may overwrite a cell
    // in an already-existing sheet row. Everything else is pull-only here.
    if (!ATS_COLUMN_KINDS.has(spec.kind)) continue;
    if (spec.tab === "master" ? !input.hasMasterRow : !input.hasStatusRow) continue;
    const key = spec.key;
    const sheetCell = input.sheet[key];
    if (sheetCell === undefined && !ATS_COLUMN_KINDS.has(spec.kind)) continue; // column missing → never written
    if (input.mergePushKeys.has(key) || input.erroredKeys.has(key)) continue;
    const fresh = input.fresh[key] ?? "";
    if (fresh === "") continue;
    const next = input.next[key] ?? "";
    if (spec.kind === "atsLink") {
      if ((sheetCell ?? "") === "") out.push({ key, value: fresh });
      continue;
    }
    if (spec.kind === "aiScore" || spec.kind === "aiBreakdown") {
      if (input.scored || (sheetCell ?? "") === "" || !cellsEqual(spec, fresh, next, input.ctx)) out.push({ key, value: fresh });
      continue;
    }
    if (!cellsEqual(spec, fresh, next, input.ctx)) out.push({ key, value: fresh });
  }
  return out;
}

// ─── Plan ────────────────────────────────────────────────────────────────────

function specOf(key: string): FieldSpec {
  const s = FIELD_SPECS.find((f) => f.key === key);
  if (!s) throw new Error(`Unknown field key ${key}`);
  return s;
}

function rowIndexFor(item: WorkItem, tab: Tab): number | null {
  return tab === "master" ? (item.masterRow?.index ?? null) : (item.statusRow?.index ?? null);
}

/** Step 9a: compute cells and rows to write (pure given the context; no I/O). */
export function planPushes(ctx: SyncContext): PushPlan {
  const data = ctx.data;
  if (!data) throw new Error("planPushes: readSheet() has not run");
  const cc: CellContext = { timezone: ctx.job.timezone };
  const plan: PushPlan = { cells: [], appendMaster: [], appendStatus: [] };

  for (const item of ctx.items) {
    if (item.cls === "ARCHIVE") continue;
    const app = item.app;
    if (item.cls === "APPEND") {
      if (!app || app.archivedAt !== null || ctx.dryRun) continue;
      const cells = atsCells(FIELD_SPECS, buildAtsSide(app, ctx));
      plan.appendMaster.push({ item, row: buildAppendRow(data.master.headers, data.master.resolved, "master", cells) });
      plan.appendStatus.push({ item, row: buildAppendRow(data.status.headers, data.status.resolved, "status", cells) });
      for (const spec of FIELD_SPECS) {
        if (spec.direction === "ignore") continue;
        const resolved = spec.tab === "master" ? data.master.resolved : data.status.resolved;
        if (resolved.byKey[spec.key] !== undefined) item.push.written[spec.key] = cells[spec.key] ?? "";
      }
      continue;
    }
    if (!app && !ctx.dryRun) continue; // NEW row that could not be created
    const fresh = app ? atsCells(FIELD_SPECS, buildAtsSide(app, ctx)) : {};
    const next = item.merge?.nextValues ?? item.baseValues ?? {};
    const sheet = itemSheetCells(item, ctx).all;
    const planned = new Map<string, string>();

    for (const push of item.merge?.pushes ?? []) {
      if (push.spec.kind === "lastSynced" || item.erroredKeys.has(push.key)) continue;
      // Drive is the source of truth for existing rows: never write a
      // conflict-resolution push back into an existing cell unless it's one
      // of the ATS-computed append columns.
      if (!ATS_COLUMN_KINDS.has(push.spec.kind)) continue;
      if (!app && push.spec.kind !== "atsLink") continue;
      planned.set(push.key, push.value);
    }
    if (app) {
      for (const r of refreshPushes({
        fresh,
        next,
        sheet,
        erroredKeys: item.erroredKeys,
        scored: item.flags.scored,
        hasMasterRow: item.masterRow !== null,
        hasStatusRow: item.statusRow !== null,
        mergePushKeys: new Set(planned.keys()),
        ctx: cc,
      })) {
        planned.set(r.key, r.value);
      }
    }
    // Status-tab mirrors follow the master value when it is (re)written.
    for (const [master, mirror] of [
      ["master.name", "status.name"],
      ["master.phone", "status.phone"],
      ["master.resumeLink", "status.resumeLink"],
      ["master.location", "status.location"],
    ] as const) {
      if (planned.has(master) && item.statusRow && sheet[mirror] !== undefined && !planned.has(mirror)) {
        planned.set(mirror, planned.get(master) ?? "");
      }
    }
    const touched =
      planned.size > 0 ||
      (item.merge?.changed ?? false) ||
      item.flags.pulled ||
      item.flags.formChanged ||
      item.flags.resumeChanged ||
      item.flags.parsed ||
      item.flags.scored;
    if (touched && item.masterRow && !ctx.dryRun && fresh["master.lastSynced"]) {
      planned.set("master.lastSynced", fresh["master.lastSynced"]);
    }
    for (const [key, value] of planned) {
      const spec = specOf(key);
      const rowIndex = rowIndexFor(item, spec.tab);
      if (rowIndex === null) continue;
      const resolved = spec.tab === "master" ? data.master.resolved : data.status.resolved;
      if (resolved.byKey[key] === undefined) continue;
      plan.cells.push({ tab: spec.tab, rowIndex, key, value, cellText: cellTextFor(spec, value) });
      item.push.written[key] = value;
    }
  }
  return plan;
}

// ─── ATS columns ─────────────────────────────────────────────────────────────

/** Step 9b: append the ATS columns absent from the master header row. */
export async function ensureAtsColumns(ctx: SyncContext): Promise<string[]> {
  const data = ctx.data;
  if (!data) throw new Error("ensureAtsColumns: readSheet() has not run");
  const master = data.master;
  const missing = planAtsColumns(master.resolved);
  ctx.report.detail.push.columnsAdded = missing;
  if (missing.length === 0 || ctx.dryRun) return missing;

  const existing = existingHeaderCount(master.headers);
  const cols = await appendHeaderColumns(ctx.job.trackerSheetId, master.title, master.sheetId, missing, existing, master.columnCount);
  missing.forEach((header, i) => {
    const col = cols[i];
    if (col === undefined) return;
    const idx = col - 1;
    while (master.headers.length <= idx) master.headers.push("");
    master.headers[idx] = header;
    master.resolved.byKey[ATS_COLUMN_KEYS[header]] = idx;
  });
  master.columnCount = Math.max(master.columnCount, master.headers.length);
  logger.info({ operation: "sync.job", jobId: ctx.job.id, syncRunId: ctx.syncRunId, phase: "push", columnsAdded: missing }, "ATS columns appended");
  return missing;
}

// ─── Write ───────────────────────────────────────────────────────────────────

/** Step 9c: ONE batchUpdate for all cells, ONE append per tab; record row indexes. */
export async function writePushes(ctx: SyncContext, plan: PushPlan): Promise<void> {
  const data = ctx.data;
  if (!data) throw new Error("writePushes: readSheet() has not run");
  const counts = ctx.report.detail.push;
  const touchedApps = new Set<string>();

  const writes: CellWrite[] = [];
  for (const cell of plan.cells) {
    const tab = cell.tab === "master" ? data.master : data.status;
    const col = tab.resolved.byKey[cell.key];
    if (col === undefined) continue;
    writes.push({ tab: tab.title, rowIndex: dataRowToSheetRow(cell.rowIndex), colIndex: colIndexToSheetCol(col), value: cell.cellText });
  }
  if (ctx.dryRun) {
    counts.cellsWritten = writes.length;
    return;
  }

  counts.cellsWritten = await batchWriteCells(ctx.job.trackerSheetId, writes);
  for (const cell of plan.cells) {
    const spec = specOf(cell.key);
    const item = ctx.items.find((i) => rowIndexFor(i, cell.tab) === cell.rowIndex && i.cls !== "ARCHIVE" && i.cls !== "APPEND");
    if (!item) continue;
    item.push.cellsWritten += 1;
    if (!ATS_COLUMN_KINDS.has(spec.kind) && item.app) touchedApps.add(item.app.id);
  }

  const masterFirst = await appendRows(ctx.job.trackerSheetId, data.master.title, plan.appendMaster.map((a) => a.row));
  if (masterFirst !== null) {
    plan.appendMaster.forEach((a, i) => {
      a.item.push.appendedMasterRow = masterFirst + i - 1;
      if (a.item.app) touchedApps.add(a.item.app.id);
    });
  }
  const statusFirst = await appendRows(ctx.job.trackerSheetId, data.status.title, plan.appendStatus.map((a) => a.row));
  if (statusFirst !== null) {
    plan.appendStatus.forEach((a, i) => {
      a.item.push.appendedStatusRow = statusFirst + i - 1;
    });
  }
  counts.masterRowsAppended = plan.appendMaster.length;
  counts.statusRowsAppended = plan.appendStatus.length;
  ctx.report.pushed = touchedApps.size;
  for (const a of plan.appendMaster) {
    if (a.item.app) {
      const from = a.item.app.stage;
      ctx.report.detail.stageChanges.push({ applicationId: a.item.app.id, email: a.item.email, from: "", to: from, direction: "push" });
    }
  }
  logger.info(
    { operation: "sync.job", jobId: ctx.job.id, syncRunId: ctx.syncRunId, phase: "push", cellsWritten: counts.cellsWritten, masterRowsAppended: counts.masterRowsAppended, statusRowsAppended: counts.statusRowsAppended, pushed: ctx.report.pushed },
    "Sheet writes complete"
  );
}

// ─── Snapshot hashes ─────────────────────────────────────────────────────────

/**
 * Row hashes as the sheet will read back after this run: the current
 * normalised cells overlaid with the values written (appended rows: the
 * written values alone).
 */
export function computeRowHashes(item: WorkItem, ctx: SyncContext): { master: string | null; status: string | null } {
  const data = ctx.data;
  if (!data) return { master: null, status: null };
  const current = itemSheetCells(item, ctx);
  const overlay = (tab: Tab, base: Record<string, string | undefined>, hasRow: boolean): string | null => {
    if (!hasRow) return null;
    const resolved = tab === "master" ? data.master.resolved : data.status.resolved;
    const cells: Record<string, string | undefined> = {};
    for (const spec of FIELD_SPECS) {
      if (spec.tab !== tab) continue;
      const present = resolved.byKey[spec.key] !== undefined;
      const written = item.push.written[spec.key];
      cells[spec.key] = !present ? undefined : written !== undefined ? written : (base[spec.key] ?? "");
    }
    return hashRow(FIELD_SPECS, tab, cells);
  };
  const hasMaster = item.masterRow !== null || item.push.appendedMasterRow !== null;
  const hasStatus = item.statusRow !== null || item.push.appendedStatusRow !== null;
  return { master: overlay("master", current.master, hasMaster), status: overlay("status", current.status, hasStatus) };
}
