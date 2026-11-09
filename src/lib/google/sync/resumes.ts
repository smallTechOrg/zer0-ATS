/**
 * Resume-file matching for the job's `Candidate Resumes/` folder
 * (spec/data.md → Lifecycle: Sync, step 6). Pure.
 */
import { matchByTokens, nameTokens } from "@/lib/names";
import { extractDriveFileId } from "./columns";

export interface DriveFileLite {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  webViewLink: string;
}

/** Drop the extension and any trailing ` (n)` copy suffixes: `A - Resume (1).pdf` → `A - Resume`. */
export function stripResumeSuffixes(name: string): string {
  let s = name.trim();
  s = s.replace(/\.[A-Za-z0-9]{1,5}$/, "");
  for (;;) {
    const next = s.replace(/\s*\(\d+\)\s*$/, "");
    if (next === s) break;
    s = next;
  }
  return s.trim();
}

/** The file with the latest `modifiedTime` (ties → first in list order). */
export function pickNewest<T extends { modifiedTime: string }>(files: T[]): T | null {
  let best: T | null = null;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const f of files) {
    const ms = new Date(f.modifiedTime).getTime();
    if (best === null || ms > bestMs) {
      best = f;
      bestMs = ms;
    }
  }
  return best;
}

export interface ResumeMatch {
  fileId: string;
  file: DriveFileLite | null;
  via: "link" | "name";
  duplicatesSkipped: number;
}

function fileMatchesName(file: DriveFileLite, first: string, last: string[]): boolean {
  const tokens = new Set(nameTokens(stripResumeSuffixes(file.name)));
  if (!tokens.has(first)) return false;
  return last.every((t) => tokens.has(t));
}

/**
 * Find the candidate's resume: the Resume Link's file ID first (when it is
 * present in `files`); else the newest file whose name tokens contain the
 * candidate's first-name and last-name tokens (last name "" → first token
 * alone, which must identify a single distinct base filename). Other matching
 * files are counted in `duplicatesSkipped`.
 */
export function matchResumeFile(
  files: DriveFileLite[],
  candidate: { firstName: string; lastName: string },
  resumeLinkCell?: string,
): ResumeMatch | null {
  const linkedId = resumeLinkCell ? extractDriveFileId(resumeLinkCell) : null;
  if (linkedId) {
    const file = files.find((f) => f.id === linkedId);
    if (file) return { fileId: linkedId, file, via: "link", duplicatesSkipped: 0 };
  }

  const first = nameTokens(candidate.firstName)[0];
  const last = nameTokens(candidate.lastName);
  if (first) {
    const matches = files.filter((f) => fileMatchesName(f, first, last));
    if (matches.length > 0) {
      if (last.length === 0) {
        const distinct = new Set(matches.map((f) => nameTokens(stripResumeSuffixes(f.name)).join(" ")));
        if (distinct.size > 1) return linkedId ? { fileId: linkedId, file: null, via: "link", duplicatesSkipped: 0 } : null;
      }
      const newest = pickNewest(matches)!;
      return { fileId: newest.id, file: newest, via: "name", duplicatesSkipped: matches.length - 1 };
    }
  }

  if (linkedId) return { fileId: linkedId, file: null, via: "link", duplicatesSkipped: 0 };
  return null;
}

/** Files whose name matches no candidate (or is ambiguous between several). */
export function unmatchedResumeFiles(
  files: DriveFileLite[],
  candidates: { id: string; firstName: string; lastName: string }[],
): DriveFileLite[] {
  return files.filter((f) => {
    const m = matchByTokens(nameTokens(stripResumeSuffixes(f.name)), candidates);
    return m === null || m === "ambiguous";
  });
}
