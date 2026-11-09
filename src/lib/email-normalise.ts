/**
 * Candidate.email is the identity key and is compared with plain equality on
 * SQLite and Postgres alike, so every write path (ingest, CSV import, Drive
 * import, form-response matching) must store the same canonical form.
 */
export function normaliseEmail(s: string): string {
  return s.trim().toLowerCase();
}
