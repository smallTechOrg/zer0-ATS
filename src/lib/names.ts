/**
 * Name helpers shared by the sheet mapping, resume-file matching and doc-title
 * matching. Pure: no I/O, no clock.
 */

/** Trim, collapse internal whitespace. Case is preserved. */
export function normaliseName(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Lower-cased alphabetic tokens with diacritics stripped and punctuation
 * removed. `"Sai-Krishna V."` → `["sai", "krishna", "v"]`.
 */
export function nameTokens(s: string): string[] {
  return s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((t) => t.length > 0);
}

export interface NamedCandidate {
  id: string;
  firstName: string;
  lastName: string;
}

/**
 * A candidate matches when its first-name token AND last-name token are both
 * present in `titleTokens`. When `lastName` is empty the first token alone must
 * match and be unique across the candidates. Several matches → "ambiguous".
 */
export function matchByTokens(
  titleTokens: string[],
  candidates: NamedCandidate[],
): { id: string } | "ambiguous" | null {
  const title = new Set(titleTokens);
  const matches: NamedCandidate[] = [];
  for (const c of candidates) {
    const first = nameTokens(c.firstName)[0];
    const last = nameTokens(c.lastName);
    if (!first) continue;
    if (last.length === 0) {
      if (!title.has(first)) continue;
      // First token alone: must be unique across candidates.
      const sameFirst = candidates.filter((o) => nameTokens(o.firstName)[0] === first);
      if (sameFirst.length > 1) continue;
      matches.push(c);
      continue;
    }
    if (title.has(first) && last.every((t) => title.has(t))) matches.push(c);
  }
  if (matches.length === 0) return null;
  if (matches.length > 1) {
    const ids = new Set(matches.map((m) => m.id));
    return ids.size === 1 ? { id: matches[0]!.id } : "ambiguous";
  }
  return { id: matches[0]!.id };
}

/** First token → firstName, the rest → lastName; a single token → lastName "". */
export function splitFullName(full: string): { firstName: string; lastName: string } {
  const parts = normaliseName(full).split(" ").filter(Boolean);
  if (parts.length === 0) return { firstName: "", lastName: "" };
  return { firstName: parts[0]!, lastName: parts.slice(1).join(" ") };
}

/** `"<First> <Last>"` trimmed and whitespace-collapsed. */
export function fullName(first: string, last: string): string {
  return normaliseName(`${first} ${last}`);
}
