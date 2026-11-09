/**
 * The single field ↔ column mapping for the tracker sheet's master and status
 * tabs (spec/data.md → "Field ↔ column mapping"), header resolution, the Status
 * vocabulary, per-kind normalisation/equality, and the two render directions
 * (`atsToCell` for pushes, `cellToPatch` for pulls).
 *
 * Pure: no Prisma, no googleapis, no clock. The sync clock and timezone are
 * passed in via `AtsSide`.
 */
import type {
  EducationLevel,
  ExperienceLevel,
  NotableProject,
  PipelineStage,
  Priority,
} from "@/types/prisma-json";
import { PIPELINE_STAGES } from "@/types/prisma-json";
import { normaliseEmail } from "@/lib/email-normalise";
import { fullName, normaliseName, splitFullName } from "@/lib/names";
import { formatSheetDate, formatSheetDateTime, parseSheetDate, sameCalendarDay, sameMinute } from "./dates";

// ─── Types ────────────────────────────────────────────────────────────────────

export type Tab = "master" | "status";
export type Direction = "both" | "pull" | "push" | "key" | "ignore";
export type SyncEntity = "Candidate" | "CandidateProfile" | "Application";

export type FieldKind =
  | "text"
  | "notes"
  | "name"
  | "email"
  | "phone"
  | "url"
  | "resumeLink"
  | "number1"
  | "experienceLevel"
  | "degree"
  | "year"
  | "list"
  | "projects"
  | "date"
  | "datetime"
  | "priority"
  | "stage"
  | "yesNo"
  | "position"
  | "aiScore"
  | "aiBreakdown"
  | "atsLink"
  | "lastSynced";

export interface FieldSpec {
  key: string;
  tab: Tab;
  header: string;
  aliases: string[];
  prefixMatch?: boolean;
  direction: Direction;
  entity: SyncEntity | null;
  field: string | null;
  kind: FieldKind;
}

export const DEFAULT_TIMEZONE = "Asia/Kolkata";

export interface CellContext {
  timezone: string;
}

// ─── Field specs ──────────────────────────────────────────────────────────────

function spec(
  key: string,
  tab: Tab,
  header: string,
  aliases: string[],
  direction: Direction,
  entity: SyncEntity | null,
  field: string | null,
  kind: FieldKind,
  prefixMatch = false,
): FieldSpec {
  return { key, tab, header, aliases, prefixMatch, direction, entity, field, kind };
}

export const ATS_COLUMNS = ["AI Score", "AI Score Breakdown", "ATS Link", "Last Synced"] as const;

export const FIELD_SPECS: FieldSpec[] = [
  // Master tab
  spec("master.date", "master", "Date", [], "pull", "Application", "appliedAt", "date"),
  spec("master.name", "master", "Candidate Name", ["Name"], "both", "Candidate", "name", "name"),
  spec("master.email", "master", "Email Address", ["Email address", "Email"], "key", "Candidate", "email", "email"),
  spec("master.phone", "master", "Phone Number", ["Phone"], "both", "Candidate", "phone", "phone"),
  spec("master.resumeLink", "master", "Resume Link", [], "both", "Candidate", "resumeDriveFileId", "resumeLink"),
  spec("master.location", "master", "Current Location", ["Location"], "both", "Candidate", "location", "text"),
  spec("master.status", "master", "Status", [], "ignore", null, null, "stage"),
  spec("master.linkedinUrl", "master", "LinkedIn URL", ["LinkedIn"], "both", "Candidate", "linkedinUrl", "url"),
  spec("master.githubUrl", "master", "GitHub / Portfolio URL", ["GitHub", "Portfolio"], "both", "Candidate", "githubUrl", "url"),
  spec("master.currentEmployer", "master", "Current Employer", ["Employer"], "both", "CandidateProfile", "currentEmployer", "text"),
  spec("master.currentTitle", "master", "Current Job Title", ["Job Title", "Current Title"], "both", "CandidateProfile", "currentTitle", "text"),
  spec("master.totalExperienceYears", "master", "Total Experience (Years)", ["Total Experience"], "both", "CandidateProfile", "totalExperienceYears", "number1", true),
  spec("master.relevantExperienceYears", "master", "Relevant AI/ML Experience (Years)", ["Relevant"], "both", "CandidateProfile", "relevantExperienceYears", "number1", true),
  spec("master.experienceLevel", "master", "Experience Level", [], "both", "CandidateProfile", "experienceLevel", "experienceLevel", true),
  spec("master.position", "master", "Position", [], "pull", null, null, "position"),
  spec("master.degree", "master", "Highest Degree", ["Degree"], "both", "CandidateProfile", "degree", "degree"),
  spec("master.fieldOfStudy", "master", "Field of Study", [], "both", "CandidateProfile", "fieldOfStudy", "text"),
  spec("master.institution", "master", "College / University", ["College", "University", "Institution"], "both", "CandidateProfile", "institution", "text"),
  spec("master.graduationYear", "master", "Graduation Year", [], "both", "CandidateProfile", "graduationYear", "year"),
  spec("master.cgpa", "master", "CGPA / Percentage", ["CGPA"], "both", "CandidateProfile", "cgpa", "text"),
  spec("master.programmingLanguages", "master", "Programming Languages", [], "both", "CandidateProfile", "programmingLanguages", "list"),
  spec("master.recruiterNotes", "master", "Recruiter Notes", ["Notes"], "both", "Candidate", "recruiterNotes", "notes"),
  spec("master.frameworksTools", "master", "AI/ML Frameworks & Tools", ["AI/ML Frameworks", "Frameworks"], "both", "CandidateProfile", "frameworksTools", "list", true),
  spec("master.skills", "master", "Key Technical Skills", ["Skills"], "both", "CandidateProfile", "skills", "list"),
  spec("master.certifications", "master", "Certifications", [], "both", "CandidateProfile", "certifications", "list"),
  spec("master.notableProjects", "master", "Notable Projects", ["Projects"], "both", "CandidateProfile", "notableProjects", "projects"),
  spec("master.nextFollowUpDate", "master", "Next Follow-up Date", ["Next Follow"], "both", "Candidate", "nextFollowUpDate", "date", true),
  spec("master.priority", "master", "Priority", [], "both", "Candidate", "priority", "priority"),
  spec("master.aiScore", "master", "AI Score", [], "push", null, null, "aiScore"),
  spec("master.aiScoreBreakdown", "master", "AI Score Breakdown", [], "push", null, null, "aiBreakdown"),
  spec("master.atsLink", "master", "ATS Link", [], "push", null, null, "atsLink"),
  spec("master.lastSynced", "master", "Last Synced", [], "push", null, null, "lastSynced"),
  // Status tab
  spec("status.appliedDate", "status", "Applied Date", [], "both", "Application", "appliedAt", "date"),
  spec("status.screeningSentDate", "status", "Screening Sent Date", [], "both", "Application", "screeningSentAt", "date"),
  spec("status.interviewDate", "status", "Interview Date", [], "both", "Application", "interviewAt", "datetime"),
  spec("status.name", "status", "Candidate Name", ["Name"], "push", null, null, "name"),
  spec("status.email", "status", "Email Address", ["Email address", "Email"], "key", "Candidate", "email", "email"),
  spec("status.stage", "status", "Status", [], "both", "Application", "stage", "stage"),
  spec("status.phone", "status", "Phone Number", ["Phone"], "push", null, null, "phone"),
  spec("status.resumeLink", "status", "Resume Link", [], "push", null, null, "resumeLink"),
  spec("status.location", "status", "Current Location", ["Location"], "push", null, null, "text"),
  spec("status.formFilled", "status", "Screening Form Filled", [], "both", "Application", "formFilled", "yesNo", true),
];

export function specByKey(key: string): FieldSpec {
  const s = FIELD_SPECS.find((f) => f.key === key);
  if (!s) throw new Error(`Unknown field key: ${key}`);
  return s;
}

// ─── Status vocabulary ────────────────────────────────────────────────────────

export const STATUS_VOCAB: Record<PipelineStage, string> = {
  NEW: "New",
  SCREENING_SENT: "Screening Sent",
  FORM_FILLED: "Form Filled",
  ON_HOLD: "On Hold",
  SHORTLISTED: "Shortlisted",
  INTERVIEW_SCHEDULED: "Interview Scheduled",
  FEEDBACK_COMPLETED: "Feedback Completed",
  HIRED: "Hired",
  REJECTED: "Rejected",
};

const STATUS_READ_ALIASES: Record<string, PipelineStage> = {
  selected: "HIRED",
  "not selected": "REJECTED",
};

/** Sheet Status cell → stage. Blank → `NEW`; unrecognised → `"UNKNOWN"`. */
export function stageFromCell(cell: string): PipelineStage | "UNKNOWN" {
  const s = collapseWs(cell).toLowerCase();
  if (s === "") return "NEW";
  for (const stage of PIPELINE_STAGES) {
    if (STATUS_VOCAB[stage].toLowerCase() === s) return stage;
  }
  const alias = STATUS_READ_ALIASES[s];
  if (alias) return alias;
  const enumForm = s.replace(/[\s-]+/g, "_").toUpperCase();
  if ((PIPELINE_STAGES as readonly string[]).includes(enumForm)) return enumForm as PipelineStage;
  return "UNKNOWN";
}

export function stageToCell(stage: PipelineStage): string {
  return STATUS_VOCAB[stage];
}

// ─── Header resolution ────────────────────────────────────────────────────────

export function collapseWs(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

function headerKey(h: string): string {
  return collapseWs(h).toLowerCase();
}

export interface ResolvedHeaders {
  byKey: Record<string, number>;
  missing: string[];
  unknownHeaders: string[];
}

/**
 * Map each mapped field of `tab` to a 0-based column index. Headers are
 * matched case-insensitively, trimmed and whitespace-collapsed, on the header
 * text and its aliases; specs flagged `prefixMatch` also accept headers that
 * start with the header/alias text. The first matching column wins.
 */
export function resolveHeaders(headers: string[], tab: Tab): ResolvedHeaders {
  const norm = headers.map(headerKey);
  const byKey: Record<string, number> = {};
  const used = new Set<number>();
  const missing: string[] = [];

  const findExact = (names: string[]): number => {
    for (const n of names) {
      const idx = norm.findIndex((h, i) => h === n && !used.has(i));
      if (idx >= 0) return idx;
    }
    return -1;
  };
  const findPrefix = (names: string[]): number => {
    for (const n of names) {
      const idx = norm.findIndex((h, i) => h.startsWith(n) && !used.has(i));
      if (idx >= 0) return idx;
    }
    return -1;
  };

  // Two passes so exact matches always beat prefix matches of other specs.
  const specs = FIELD_SPECS.filter((s) => s.tab === tab);
  const pending: FieldSpec[] = [];
  for (const s of specs) {
    const names = [s.header, ...s.aliases].map(headerKey);
    const idx = findExact(names);
    if (idx >= 0) {
      byKey[s.key] = idx;
      used.add(idx);
    } else if (s.prefixMatch) {
      pending.push(s);
    }
  }
  for (const s of pending) {
    const names = [s.header, ...s.aliases].map(headerKey);
    const idx = findPrefix(names);
    if (idx >= 0) {
      byKey[s.key] = idx;
      used.add(idx);
    }
  }
  for (const s of specs) {
    if (byKey[s.key] === undefined && (s.direction === "both" || s.direction === "pull" || s.direction === "key")) {
      missing.push(s.key);
    }
  }
  const unknownHeaders = headers.filter((h, i) => !used.has(i) && collapseWs(h) !== "");
  return { byKey, missing, unknownHeaders };
}

export const EMAIL_HEADER_ALIASES = ["Email Address", "Email address", "Email", "E-mail", "Email ID"];
const TIMESTAMP_HEADER_ALIASES = ["Timestamp", "Time stamp", "Submitted At"];

/** 0-based index of the email column, or -1. */
export function findEmailColumn(headers: string[]): number {
  const norm = headers.map(headerKey);
  const wanted = EMAIL_HEADER_ALIASES.map(headerKey);
  for (const w of wanted) {
    const i = norm.indexOf(w);
    if (i >= 0) return i;
  }
  return norm.findIndex((h) => /\be-?mail\b/.test(h));
}

/** 0-based index of the Timestamp column, or -1. */
export function findTimestampColumn(headers: string[]): number {
  const norm = headers.map(headerKey);
  const wanted = TIMESTAMP_HEADER_ALIASES.map(headerKey);
  for (const w of wanted) {
    const i = norm.indexOf(w);
    if (i >= 0) return i;
  }
  return -1;
}

// ─── Tab detection ────────────────────────────────────────────────────────────

export function classifyTab(headers: string[]): "responses" | "master" | "status" | null {
  const norm = headers.map(headerKey);
  if (norm.includes("recruiter notes")) return "master";
  if (norm.some((h) => h.startsWith("screening form filled"))) return "status";
  if (norm.includes("timestamp") && findEmailColumn(headers) >= 0) return "responses";
  return null;
}

export interface DetectedTabs {
  responsesTabName: string | null;
  masterTabName: string | null;
  statusTabName: string | null;
  detectedBy: { master: "header" | null; status: "header" | null };
}

/**
 * Pre-select tabs: responses = first tab titled `Form Responses…`; master =
 * first remaining tab whose header row contains `Recruiter Notes`; status =
 * first remaining tab whose header row contains `Screening Form Filled`.
 * No tab is picked twice.
 */
export function detectTabs(tabs: { title: string; headers: string[] }[]): DetectedTabs {
  const taken = new Set<string>();
  let responsesTabName: string | null = null;
  for (const t of tabs) {
    if (/^form responses/i.test(t.title.trim())) {
      responsesTabName = t.title;
      taken.add(t.title);
      break;
    }
  }
  let masterTabName: string | null = null;
  for (const t of tabs) {
    if (taken.has(t.title)) continue;
    if (t.headers.map(headerKey).includes("recruiter notes")) {
      masterTabName = t.title;
      taken.add(t.title);
      break;
    }
  }
  let statusTabName: string | null = null;
  for (const t of tabs) {
    if (taken.has(t.title)) continue;
    if (t.headers.map(headerKey).some((h) => h.startsWith("screening form filled"))) {
      statusTabName = t.title;
      taken.add(t.title);
      break;
    }
  }
  return {
    responsesTabName,
    masterTabName,
    statusTabName,
    detectedBy: { master: masterTabName ? "header" : null, status: statusTabName ? "header" : null },
  };
}

// ─── Value helpers ────────────────────────────────────────────────────────────

const BLANK_TOKENS = new Set(["", "-", "–", "—", "na", "n/a", "not provided", "no attachment", "none", "nil"]);

export function isBlankToken(s: string): boolean {
  return BLANK_TOKENS.has(collapseWs(s).toLowerCase());
}

/** Extract a Drive file ID from any of the usual Drive URL shapes, or a bare ID. */
export function extractDriveFileId(s: string): string | null {
  const v = s.trim();
  if (!v) return null;
  const m1 = /\/(?:file|document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]{10,})/.exec(v);
  if (m1?.[1]) return m1[1];
  const m2 = /[?&]id=([A-Za-z0-9_-]{10,})/.exec(v);
  if (m2?.[1]) return m2[1];
  if (/^[A-Za-z0-9_-]{20,}$/.test(v)) return v;
  return null;
}

export function splitList(s: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of s.split(/[,;|]/)) {
    const item = collapseWs(raw);
    if (!item) continue;
    const k = item.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

export function joinList(items: string[]): string {
  return items.map(collapseWs).filter(Boolean).join(", ");
}

export function splitProjects(s: string): NotableProject[] {
  const seen = new Set<string>();
  const out: NotableProject[] = [];
  for (const raw of s.split(/\r?\n|;/)) {
    const line = collapseWs(raw);
    if (!line) continue;
    const dash = / [—–-] /.exec(line);
    const name = dash ? line.slice(0, dash.index).trim() : line;
    const description = dash ? line.slice(dash.index + dash[0].length).trim() || null : null;
    const k = name.toLowerCase();
    if (!name || seen.has(k)) continue;
    seen.add(k);
    out.push({ name, description, url: null });
  }
  return out;
}

export function joinProjects(projects: NotableProject[]): string {
  return projects
    .map((p) => (p.description ? `${collapseWs(p.name)} — ${collapseWs(p.description)}` : collapseWs(p.name)))
    .filter(Boolean)
    .join("; ");
}

const EXPERIENCE_LABELS: Record<ExperienceLevel, string> = {
  FRESHER: "Fresher",
  ENTRY_LEVEL: "Entry-level",
  MID_LEVEL: "Mid-level",
  SENIOR: "Senior",
  LEAD: "Lead",
};

export function experienceLevelFromCell(cell: string): ExperienceLevel | null {
  const s = collapseWs(cell).toLowerCase();
  if (!s) return null;
  if (/fresher/.test(s)) return "FRESHER";
  if (/entry/.test(s)) return "ENTRY_LEVEL";
  if (/mid/.test(s)) return "MID_LEVEL";
  if (/senior/.test(s)) return "SENIOR";
  if (/lead|principal/.test(s)) return "LEAD";
  const enumForm = s.replace(/[\s-]+/g, "_").toUpperCase();
  if (enumForm in EXPERIENCE_LABELS) return enumForm as ExperienceLevel;
  return null;
}

export function experienceLevelToCell(level: ExperienceLevel | null): string {
  return level ? EXPERIENCE_LABELS[level] : "";
}

const PRIORITY_LABELS: Record<Priority, string> = { HIGH: "High", MEDIUM: "Medium", LOW: "Low" };

export function priorityFromCell(cell: string): Priority | null {
  const s = collapseWs(cell).toLowerCase();
  if (!s) return null;
  if (/^high/.test(s)) return "HIGH";
  if (/^med/.test(s)) return "MEDIUM";
  if (/^low/.test(s)) return "LOW";
  return null;
}

export function priorityToCell(p: Priority | null): string {
  return p ? PRIORITY_LABELS[p] : "";
}

/** Derive an education level from a free-text degree (spec table row 16). */
export function educationLevelFromDegree(degree: string): EducationLevel {
  const s = collapseWs(degree).toLowerCase();
  if (!s) return "NONE";
  if (/ph\.?d|doctor/.test(s)) return "PHD";
  if (/master|m\.?tech|m\.?sc|mba|\bm\.?e\b|\bms\b|\bmca\b|m\.?com/.test(s)) return "MASTER";
  if (/bachelor|b\.?tech|b\.?e\b|b\.?sc|bca|b\.?com|\bba\b|\bbs\b/.test(s)) return "BACHELOR";
  if (/diploma|associate/.test(s)) return "ASSOCIATE";
  return "NONE";
}

export function graduationYearFromCell(cell: string): number | null {
  const m = /(?:^|\D)((?:19|20)\d{2})(?:\D|$)/.exec(cell);
  if (!m?.[1]) return null;
  const y = Number(m[1]);
  return y >= 1950 && y <= 2100 ? y : null;
}

export function yesNoFromCell(cell: string): boolean | null {
  const s = collapseWs(cell).toLowerCase();
  if (["yes", "y", "true", "1", "filled", "done"].includes(s)) return true;
  if (["no", "n", "false", "0", ""].includes(s)) return false;
  return null;
}

export function formatNumber1(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

function digitsOnly(s: string): string {
  return s.replace(/\D+/g, "");
}

function canonicalUrl(s: string): string {
  return collapseWs(s)
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/+$/, "");
}

// ─── normaliseCell ────────────────────────────────────────────────────────────

/**
 * Trim/collapse a raw sheet cell and render it in canonical `toSheet` form so
 * that snapshot values, ATS renderings and sheet cells are directly comparable.
 * Unparseable non-blank values are returned trimmed but otherwise unchanged so
 * the caller can surface an error.
 */
export function normaliseCell(spec: FieldSpec, raw: string | undefined, ctx: CellContext = { timezone: DEFAULT_TIMEZONE }): string {
  const input = raw ?? "";
  if (spec.kind === "notes") {
    return input
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((l) => l.replace(/[ \t]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  if (spec.kind === "projects") {
    if (isBlankToken(input)) return "";
    return joinProjects(splitProjects(input));
  }
  const s = collapseWs(input);
  if (isBlankToken(s)) return "";
  switch (spec.kind) {
    case "name":
      return normaliseName(s);
    case "email":
      return normaliseEmail(s);
    case "date": {
      const d = parseSheetDate(s, ctx.timezone);
      return d ? formatSheetDate(d, ctx.timezone) : s;
    }
    case "datetime": {
      const d = parseSheetDate(s, ctx.timezone);
      return d ? formatSheetDateTime(d, ctx.timezone) : s;
    }
    case "list":
      return joinList(splitList(s));
    case "stage": {
      const st = stageFromCell(s);
      return st === "UNKNOWN" ? s : stageToCell(st);
    }
    case "priority": {
      const p = priorityFromCell(s);
      return p ? priorityToCell(p) : s;
    }
    case "experienceLevel": {
      const e = experienceLevelFromCell(s);
      return e ? experienceLevelToCell(e) : s;
    }
    case "number1": {
      const n = Number.parseFloat(s.replace(/[^0-9.+-]/g, ""));
      return Number.isFinite(n) ? formatNumber1(n) : s;
    }
    case "year": {
      const y = graduationYearFromCell(s);
      return y === null ? "" : String(y);
    }
    case "resumeLink":
      return extractDriveFileId(s) ?? s;
    case "yesNo": {
      const b = yesNoFromCell(s);
      return b === null ? s : b ? "Yes" : "No";
    }
    default:
      return s;
  }
}

// ─── cellsEqual ───────────────────────────────────────────────────────────────

/** Per-kind equality from the mapping tables' `equals` column. */
export function cellsEqual(spec: FieldSpec, a: string, b: string, ctx: CellContext = { timezone: DEFAULT_TIMEZONE }): boolean {
  const x = collapseWs(a);
  const y = collapseWs(b);
  if (x === y) return true;
  switch (spec.kind) {
    case "name":
      return x.toLowerCase() === y.toLowerCase();
    case "email":
      return normaliseEmail(x) === normaliseEmail(y);
    case "phone":
      return digitsOnly(x) === digitsOnly(y);
    case "url":
      return canonicalUrl(x) === canonicalUrl(y);
    case "number1":
    case "year":
    case "aiScore": {
      const nx = Number.parseFloat(x);
      const ny = Number.parseFloat(y);
      if (Number.isFinite(nx) && Number.isFinite(ny)) return Math.abs(nx - ny) <= 0.05;
      return false;
    }
    case "list": {
      const sx = new Set(splitList(x).map((i) => i.toLowerCase()));
      const sy = new Set(splitList(y).map((i) => i.toLowerCase()));
      return sx.size === sy.size && [...sx].every((i) => sy.has(i));
    }
    case "projects": {
      const sx = new Set(splitProjects(x).map((p) => p.name.toLowerCase()));
      const sy = new Set(splitProjects(y).map((p) => p.name.toLowerCase()));
      return sx.size === sy.size && [...sx].every((i) => sy.has(i));
    }
    case "date": {
      const dx = parseSheetDate(x, ctx.timezone);
      const dy = parseSheetDate(y, ctx.timezone);
      return !!dx && !!dy && sameCalendarDay(dx, dy, ctx.timezone);
    }
    case "datetime":
    case "lastSynced": {
      const dx = parseSheetDate(x, ctx.timezone);
      const dy = parseSheetDate(y, ctx.timezone);
      return !!dx && !!dy && sameMinute(dx, dy);
    }
    case "resumeLink": {
      const ix = extractDriveFileId(x);
      const iy = extractDriveFileId(y);
      return ix !== null && ix === iy;
    }
    case "stage": {
      const sx = stageFromCell(x);
      const sy = stageFromCell(y);
      return sx !== "UNKNOWN" && sx === sy;
    }
    case "priority": {
      const px = priorityFromCell(x);
      return px !== null && px === priorityFromCell(y);
    }
    case "experienceLevel": {
      const ex = experienceLevelFromCell(x);
      return ex !== null && ex === experienceLevelFromCell(y);
    }
    case "yesNo": {
      const bx = yesNoFromCell(x);
      return bx !== null && bx === yesNoFromCell(y);
    }
    case "notes":
      return a.replace(/\r\n?/g, "\n").trim() === b.replace(/\r\n?/g, "\n").trim();
    default:
      return false;
  }
}

// ─── ATS side → cell ──────────────────────────────────────────────────────────

export interface AtsCandidate {
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  linkedinUrl: string | null;
  githubUrl: string | null;
  location: string | null;
  resumeDriveFileId: string | null;
  priority: Priority | null;
  nextFollowUpDate: string | null;
  recruiterNotes: string | null;
}

export interface AtsProfile {
  currentEmployer: string | null;
  currentTitle: string | null;
  totalExperienceYears: number;
  relevantExperienceYears: number | null;
  experienceLevel: ExperienceLevel | null;
  degree: string | null;
  fieldOfStudy: string | null;
  institution: string | null;
  graduationYear: number | null;
  cgpa: string | null;
  programmingLanguages: string[];
  frameworksTools: string[];
  skills: string[];
  certifications: string[];
  notableProjects: NotableProject[];
}

export interface AtsApplication {
  id: string;
  stage: PipelineStage;
  appliedAt: string;
  screeningSentAt: string | null;
  interviewAt: string | null;
  formFilledAt: string | null;
  hasFormResponse: boolean;
}

export interface AtsScore {
  total: number;
  skillsScore: number;
  experienceScore: number;
  educationScore: number;
  relevanceScore: number;
}

export interface AtsSide {
  candidate: AtsCandidate;
  profile: AtsProfile | null;
  application: AtsApplication;
  score: AtsScore | null;
  jobTitle: string;
  appUrl: string;
  timezone: string;
  /** ISO instant of the sync run (passed in; never `Date.now()`). */
  clock: string;
}

function isoToDate(iso: string | null): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

function dateCell(iso: string | null, tz: string): string {
  const d = isoToDate(iso);
  return d ? formatSheetDate(d, tz) : "";
}

function dateTimeCell(iso: string | null, tz: string): string {
  const d = isoToDate(iso);
  return d ? formatSheetDateTime(d, tz) : "";
}

/** Render the ATS value of one field in `toSheet` form ("" when absent). */
export function atsToCell(spec: FieldSpec, ats: AtsSide): string {
  const { candidate: c, profile: p, application: a, timezone: tz } = ats;
  switch (spec.key) {
    case "master.date":
    case "status.appliedDate":
      return dateCell(a.appliedAt, tz);
    case "master.name":
    case "status.name":
      return fullName(c.firstName, c.lastName);
    case "master.email":
    case "status.email":
      return normaliseEmail(c.email);
    case "master.phone":
    case "status.phone":
      return collapseWs(c.phone ?? "");
    case "master.resumeLink":
    case "status.resumeLink":
      return c.resumeDriveFileId ?? "";
    case "master.location":
    case "status.location":
      return collapseWs(c.location ?? "");
    case "master.status":
      return "";
    case "master.linkedinUrl":
      return collapseWs(c.linkedinUrl ?? "");
    case "master.githubUrl":
      return collapseWs(c.githubUrl ?? "");
    case "master.currentEmployer":
      return collapseWs(p?.currentEmployer ?? "");
    case "master.currentTitle":
      return collapseWs(p?.currentTitle ?? "");
    case "master.totalExperienceYears":
      return p ? formatNumber1(p.totalExperienceYears) : "";
    case "master.relevantExperienceYears":
      return p && p.relevantExperienceYears !== null ? formatNumber1(p.relevantExperienceYears) : "";
    case "master.experienceLevel":
      return experienceLevelToCell(p?.experienceLevel ?? null);
    case "master.position":
      return collapseWs(ats.jobTitle);
    case "master.degree":
      return collapseWs(p?.degree ?? "");
    case "master.fieldOfStudy":
      return collapseWs(p?.fieldOfStudy ?? "");
    case "master.institution":
      return collapseWs(p?.institution ?? "");
    case "master.graduationYear":
      return p?.graduationYear ? String(p.graduationYear) : "";
    case "master.cgpa":
      return collapseWs(p?.cgpa ?? "");
    case "master.programmingLanguages":
      return joinList(p?.programmingLanguages ?? []);
    case "master.recruiterNotes":
      return normaliseCell(spec, c.recruiterNotes ?? "");
    case "master.frameworksTools":
      return joinList(p?.frameworksTools ?? []);
    case "master.skills":
      return joinList(p?.skills ?? []);
    case "master.certifications":
      return joinList(p?.certifications ?? []);
    case "master.notableProjects":
      return joinProjects(p?.notableProjects ?? []);
    case "master.nextFollowUpDate":
      return dateCell(c.nextFollowUpDate, tz);
    case "master.priority":
      return priorityToCell(c.priority);
    case "master.aiScore":
      return ats.score ? String(Math.round(ats.score.total)) : "";
    case "master.aiScoreBreakdown": {
      const s = ats.score;
      if (!s) return "";
      return `skills ${Math.round(s.skillsScore)} / exp ${Math.round(s.experienceScore)} / edu ${Math.round(s.educationScore)} / rel ${Math.round(s.relevanceScore)}`;
    }
    case "master.atsLink":
      return `${ats.appUrl.replace(/\/+$/, "")}/applications/${a.id}`;
    case "master.lastSynced":
      return dateTimeCell(ats.clock, tz);
    case "status.screeningSentDate":
      return dateCell(a.screeningSentAt, tz);
    case "status.interviewDate":
      return dateTimeCell(a.interviewAt, tz);
    case "status.stage":
      return stageToCell(a.stage);
    case "status.formFilled":
      return a.hasFormResponse || a.formFilledAt !== null ? "Yes" : "No";
    default:
      return "";
  }
}

/** `atsToCell` for every spec, keyed by field key. */
export function atsCells(specs: FieldSpec[], ats: AtsSide): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of specs) out[s.key] = atsToCell(s, ats);
  return out;
}

// ─── Cell → patch ─────────────────────────────────────────────────────────────

export interface Patch {
  entity: SyncEntity;
  field: string;
  value: unknown;
  extra?: Record<string, unknown>;
  error?: string;
}

function isoOrNull(cell: string, tz: string): string | null {
  const d = parseSheetDate(cell, tz);
  return d ? d.toISOString() : null;
}

/**
 * Convert a normalised sheet cell into a typed ATS patch. Returns null for
 * fields that are never pulled (`push`, `key`, `ignore`, `Position`).
 */
export function cellToPatch(spec: FieldSpec, cell: string, ctx: CellContext = { timezone: DEFAULT_TIMEZONE }): Patch | null {
  if (spec.direction === "push" || spec.direction === "key" || spec.direction === "ignore") return null;
  if (!spec.entity || !spec.field) return null;
  const tz = ctx.timezone;
  const v = spec.kind === "notes" ? normaliseCell(spec, cell) : collapseWs(cell);
  const blank = spec.kind === "notes" ? v === "" : isBlankToken(v);
  const entity = spec.entity;
  const field = spec.field;
  const patch = (value: unknown, extra?: Record<string, unknown>, error?: string): Patch => {
    const p: Patch = { entity, field, value };
    if (extra) p.extra = extra;
    if (error) p.error = error;
    return p;
  };

  switch (spec.kind) {
    case "name": {
      const { firstName, lastName } = splitFullName(v);
      return patch({ firstName, lastName });
    }
    case "phone":
    case "text":
    case "url":
      return patch(blank ? null : v);
    case "notes":
      return patch(blank ? null : v);
    case "degree":
      return patch(blank ? null : v, { educationLevel: educationLevelFromDegree(blank ? "" : v) });
    case "resumeLink": {
      if (blank) return patch(null);
      const id = extractDriveFileId(v);
      if (id) return patch(id);
      return patch(null, { resumeUrl: v }, `Resume Link is not a Google Drive URL: ${v}`);
    }
    case "number1": {
      if (blank) return patch(spec.key === "master.totalExperienceYears" ? 0 : null);
      const n = Number.parseFloat(v.replace(/[^0-9.+-]/g, ""));
      if (!Number.isFinite(n)) {
        return patch(spec.key === "master.totalExperienceYears" ? 0 : null, undefined, `Not a number: ${v}`);
      }
      return patch(Math.round(n * 10) / 10);
    }
    case "experienceLevel": {
      if (blank) return patch(null);
      const e = experienceLevelFromCell(v);
      return e ? patch(e) : patch(null, undefined, `Unknown experience level: ${v}`);
    }
    case "year":
      return patch(blank ? null : graduationYearFromCell(v));
    case "list":
      return patch(blank ? [] : splitList(v));
    case "projects":
      return patch(blank ? [] : splitProjects(cell));
    case "date":
    case "datetime": {
      if (blank) return patch(null);
      const iso = isoOrNull(v, tz);
      return iso ? patch(iso) : patch(null, undefined, `Unrecognised date: ${v}`);
    }
    case "priority": {
      if (blank) return patch(null);
      const p = priorityFromCell(v);
      return p ? patch(p) : patch(null, undefined, `Unknown priority: ${v}`);
    }
    case "stage": {
      const st = stageFromCell(v);
      return st === "UNKNOWN" ? patch(null, undefined, `Unknown status: ${v}`) : patch(st);
    }
    case "yesNo": {
      const b = yesNoFromCell(v);
      return b === null ? patch(false, undefined, `Unrecognised Yes/No value: ${v}`) : patch(b);
    }
    default:
      return null;
  }
}

// ─── Sheet row → cells ────────────────────────────────────────────────────────

/**
 * Normalised cells of one row for every mapped field of `tab`; `undefined`
 * when the column was not found in the header row.
 */
export function sheetCells(
  specs: FieldSpec[],
  resolved: { byKey: Record<string, number> },
  row: string[],
  tab: Tab,
  ctx: CellContext = { timezone: DEFAULT_TIMEZONE },
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const s of specs) {
    if (s.tab !== tab) continue;
    const idx = resolved.byKey[s.key];
    out[s.key] = idx === undefined ? undefined : normaliseCell(s, row[idx] ?? "", ctx);
  }
  return out;
}

/** Merge master and (optional) status cells into one keyed record. */
export function mergeSheetCells(
  masterCells: Record<string, string | undefined>,
  statusCells: Record<string, string | undefined> | undefined,
): Record<string, string | undefined> {
  return { ...masterCells, ...(statusCells ?? {}) };
}
