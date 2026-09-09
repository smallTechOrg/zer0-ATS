/**
 * Google Sheets wrappers (Phase 5). Reads use ONE values.batchGet; writes use
 * ONE values.batchUpdate / values.append per call. Every network call is
 * counted and retried once via withGoogleRetry.
 */
import { google, type sheets_v4 } from "googleapis";
import { getAuthorizedClient } from "@/lib/google/auth";
import { withGoogleRetry } from "@/lib/google/errors";

export interface SheetTabMeta {
  title: string;
  sheetId: number;
  index: number;
  rowCount: number;
  columnCount: number;
}

export interface SpreadsheetMeta {
  title: string;
  tabs: SheetTabMeta[];
}

export interface TabData {
  headers: string[];
  rows: string[][];
}

export interface CellWrite {
  tab: string;
  rowIndex: number; // 1-based sheet row
  colIndex: number; // 1-based sheet column
  value: string;
}

export interface WriteRun {
  tab: string;
  rowIndex: number;
  startCol: number;
  values: string[];
}

export interface ParsedRange {
  tab: string;
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
}

async function sheetsClient(): Promise<sheets_v4.Sheets> {
  const auth = await getAuthorizedClient();
  return google.sheets({ version: "v4", auth });
}

// ─── Pure helpers ────────────────────────────────────────────────────────────

/** 1 → "A", 26 → "Z", 27 → "AA", 702 → "ZZ". */
export function columnLetter(n: number): string {
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`columnLetter: column must be a positive integer (got ${n})`);
  }
  let s = "";
  let x = n;
  while (x > 0) {
    const rem = (x - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

/** "A" → 1, "AA" → 27. */
export function columnNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function quoteTab(tab: string): string {
  return `'${tab.replace(/'/g, "''")}'`;
}

/** A1 reference for one cell, e.g. a1("Status tracker", 3, 2) → "'Status tracker'!B3". */
export function a1(tab: string, row: number, col: number): string {
  return `${quoteTab(tab)}!${columnLetter(col)}${row}`;
}

function rangeA1(tab: string, row: number, startCol: number, endCol: number): string {
  return `${quoteTab(tab)}!${columnLetter(startCol)}${row}:${columnLetter(endCol)}${row}`;
}

/**
 * Coalesce cell writes into contiguous same-row runs (sorted by tab, row,
 * column). When the same cell appears twice the last value wins.
 */
export function coalesceWrites(writes: CellWrite[]): WriteRun[] {
  const cells = new Map<string, CellWrite>();
  for (const w of writes) cells.set(`${w.tab} ${w.rowIndex} ${w.colIndex}`, w);
  const sorted = [...cells.values()].sort(
    (x, y) => x.tab.localeCompare(y.tab) || x.rowIndex - y.rowIndex || x.colIndex - y.colIndex
  );
  const runs: WriteRun[] = [];
  let current: WriteRun | null = null;
  for (const w of sorted) {
    if (
      current &&
      current.tab === w.tab &&
      current.rowIndex === w.rowIndex &&
      current.startCol + current.values.length === w.colIndex
    ) {
      current.values.push(w.value);
    } else {
      current = { tab: w.tab, rowIndex: w.rowIndex, startCol: w.colIndex, values: [w.value] };
      runs.push(current);
    }
  }
  return runs;
}

/** Parse "'Tab'!A5:D7" / "Tab!A5" / "'It''s'!B2:B2" into 1-based coordinates. */
export function parseUpdatedRange(range: string): ParsedRange | null {
  const bang = range.lastIndexOf("!");
  if (bang < 0) return null;
  let tab = range.slice(0, bang);
  if (tab.startsWith("'") && tab.endsWith("'")) tab = tab.slice(1, -1).replace(/''/g, "'");
  const cells = range.slice(bang + 1);
  const m = cells.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i);
  if (!m) return null;
  const startCol = columnNumber(m[1]);
  const startRow = Number(m[2]);
  const endCol = m[3] ? columnNumber(m[3]) : startCol;
  const endRow = m[4] ? Number(m[4]) : startRow;
  return { tab, startRow, startCol, endRow, endCol };
}

function cellString(v: unknown): string {
  if (v === null || v === undefined) return "";
  return typeof v === "string" ? v : String(v);
}

function toTabData(values: unknown[][] | null | undefined): TabData {
  const all = (values ?? []).map((r) => (r ?? []).map(cellString));
  if (all.length === 0) return { headers: [], rows: [] };
  const headers = all[0];
  const width = headers.length;
  const rows = all.slice(1).map((r) => {
    const padded = [...r];
    while (padded.length < width) padded.push("");
    return padded;
  });
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c === "")) rows.pop();
  return { headers, rows };
}

// ─── Reads ───────────────────────────────────────────────────────────────────

export async function getSpreadsheetMeta(sheetId: string): Promise<SpreadsheetMeta> {
  const sheets = await sheetsClient();
  const { data } = await withGoogleRetry("sheets", "spreadsheets.get", () =>
    sheets.spreadsheets.get({ spreadsheetId: sheetId, fields: "properties.title,sheets.properties" })
  );
  const tabs: SheetTabMeta[] = (data.sheets ?? []).map((s, i) => ({
    title: s.properties?.title ?? "",
    sheetId: s.properties?.sheetId ?? 0,
    index: s.properties?.index ?? i,
    rowCount: s.properties?.gridProperties?.rowCount ?? 0,
    columnCount: s.properties?.gridProperties?.columnCount ?? 0,
  }));
  return { title: data.properties?.title ?? "", tabs };
}

/** ONE batchGet of every requested tab ('<tab>'!A1:ZZ, formatted strings). */
export async function readTabs(sheetId: string, tabs: string[]): Promise<Record<string, TabData>> {
  const result: Record<string, TabData> = {};
  if (tabs.length === 0) return result;
  const sheets = await sheetsClient();
  const { data } = await withGoogleRetry("sheets", "values.batchGet", () =>
    sheets.spreadsheets.values.batchGet({
      spreadsheetId: sheetId,
      ranges: tabs.map((t) => `${quoteTab(t)}!A1:ZZ`),
      valueRenderOption: "FORMATTED_VALUE",
      dateTimeRenderOption: "FORMATTED_STRING",
    })
  );
  const ranges = data.valueRanges ?? [];
  tabs.forEach((tab, i) => {
    result[tab] = toTabData(ranges[i]?.values as unknown[][] | undefined);
  });
  return result;
}

/** ONE batchGet of row 1 of every requested tab. */
export async function readHeaderRows(sheetId: string, tabs: string[]): Promise<Record<string, string[]>> {
  const result: Record<string, string[]> = {};
  if (tabs.length === 0) return result;
  const sheets = await sheetsClient();
  const { data } = await withGoogleRetry("sheets", "values.batchGet", () =>
    sheets.spreadsheets.values.batchGet({
      spreadsheetId: sheetId,
      ranges: tabs.map((t) => `${quoteTab(t)}!1:1`),
      valueRenderOption: "FORMATTED_VALUE",
      dateTimeRenderOption: "FORMATTED_STRING",
    })
  );
  const ranges = data.valueRanges ?? [];
  tabs.forEach((tab, i) => {
    const first = (ranges[i]?.values ?? [])[0] as unknown[] | undefined;
    result[tab] = (first ?? []).map(cellString);
  });
  return result;
}

// ─── Writes ──────────────────────────────────────────────────────────────────

/** ONE values.batchUpdate for all writes (USER_ENTERED). Returns cells written. */
export async function batchWriteCells(sheetId: string, writes: CellWrite[]): Promise<number> {
  const runs = coalesceWrites(writes);
  if (runs.length === 0) return 0;
  const sheets = await sheetsClient();
  await withGoogleRetry("sheets", "values.batchUpdate", () =>
    sheets.spreadsheets.values.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        valueInputOption: "USER_ENTERED",
        data: runs.map((r) => ({
          range: rangeA1(r.tab, r.rowIndex, r.startCol, r.startCol + r.values.length - 1),
          majorDimension: "ROWS",
          values: [r.values],
        })),
      },
    })
  );
  return runs.reduce((n, r) => n + r.values.length, 0);
}

/**
 * ONE values.append (INSERT_ROWS, USER_ENTERED). Returns the 1-based sheet row
 * of the first appended row, or null when `rows` is empty (no call made).
 */
export async function appendRows(sheetId: string, tab: string, rows: string[][]): Promise<number | null> {
  if (rows.length === 0) return null;
  const sheets = await sheetsClient();
  const { data } = await withGoogleRetry("sheets", "values.append", () =>
    sheets.spreadsheets.values.append({
      spreadsheetId: sheetId,
      range: `${quoteTab(tab)}!A1`,
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { majorDimension: "ROWS", values: rows },
    })
  );
  const parsed = data.updates?.updatedRange ? parseUpdatedRange(data.updates.updatedRange) : null;
  return parsed ? parsed.startRow : null;
}

/**
 * Append header cells after the last existing header. Grows the grid with
 * appendDimension only when needed. Returns the 1-based column indexes written.
 */
export async function appendHeaderColumns(
  sheetId: string,
  tab: string,
  tabSheetId: number,
  headers: string[],
  existingHeaderCount: number,
  columnCount: number
): Promise<number[]> {
  if (headers.length === 0) return [];
  const sheets = await sheetsClient();
  const needed = existingHeaderCount + headers.length;
  if (needed > columnCount) {
    await withGoogleRetry("sheets", "spreadsheets.batchUpdate", () =>
      sheets.spreadsheets.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: {
          requests: [
            { appendDimension: { sheetId: tabSheetId, dimension: "COLUMNS", length: needed - columnCount } },
          ],
        },
      })
    );
  }
  const startCol = existingHeaderCount + 1;
  await withGoogleRetry("sheets", "values.update", () =>
    sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: rangeA1(tab, 1, startCol, needed),
      valueInputOption: "USER_ENTERED",
      requestBody: { majorDimension: "ROWS", values: [headers] },
    })
  );
  return headers.map((_, i) => startCol + i);
}
