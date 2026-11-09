import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { FIELD_SPECS, specByKey } from "@/lib/google/sync/columns";
import { canSkipRow, hashRow, mergeRow } from "@/lib/google/sync/merge";

interface MergeCase {
  name: string;
  key: string;
  base?: string;
  ats: string;
  sheet: string | null;
  expect: { pull?: string; push?: string; conflict?: boolean; missing?: boolean; next?: string };
}

const { cases } = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../fixtures/sheets/merge-cases.json"), "utf8"),
) as { cases: MergeCase[] };

describe("mergeRow (table-driven from merge-cases.json)", () => {
  it("has a case for every merge-rules row", () => {
    expect(cases.length).toBeGreaterThanOrEqual(40);
  });

  it.each(cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const spec = specByKey(c.key);
    const base = c.base === undefined ? undefined : { [c.key]: c.base };
    const sheet: Record<string, string | undefined> = c.sheet === null ? {} : { [c.key]: c.sheet };
    const r = mergeRow([spec], base, { [c.key]: c.ats }, sheet);

    if (c.expect.pull !== undefined) {
      expect(r.pulls.map((p) => p.value)).toEqual([c.expect.pull]);
      expect(r.pulls[0]!.key).toBe(c.key);
      expect(r.pulls[0]!.spec).toBe(spec);
    } else {
      expect(r.pulls).toEqual([]);
    }
    if (c.expect.push !== undefined) {
      expect(r.pushes.map((p) => p.value)).toEqual([c.expect.push]);
      expect(r.pushes[0]!.key).toBe(c.key);
    } else {
      expect(r.pushes).toEqual([]);
    }
    if (c.expect.conflict) {
      expect(r.conflicts).toEqual([{ key: c.key, spec, atsValue: c.ats, sheetValue: c.sheet }]);
    } else {
      expect(r.conflicts).toEqual([]);
    }
    expect(r.missingColumns).toEqual(c.expect.missing ? [c.key] : []);
    if (c.expect.next !== undefined) expect(r.nextValues[c.key]).toBe(c.expect.next);
  });

  it("never pulls, pushes or conflicts on key/ignore fields", () => {
    const r = mergeRow(
      [specByKey("master.email"), specByKey("master.status"), specByKey("status.email")],
      { "master.email": "old@example.com", "master.status": "New" },
      { "master.email": "new@example.com", "master.status": "Hired", "status.email": "new@example.com" },
      { "master.email": "other@example.com", "master.status": "Rejected", "status.email": "x@example.com" },
    );
    expect(r).toMatchObject({ pulls: [], pushes: [], conflicts: [], missingColumns: [], nextValues: {}, changed: false });
  });

  it("merges a whole row across both tabs and reports `changed` ignoring Last Synced", () => {
    const ats: Record<string, string> = {};
    const sheet: Record<string, string | undefined> = {};
    const base: Record<string, string> = {};
    for (const s of FIELD_SPECS) {
      ats[s.key] = "";
      sheet[s.key] = "";
      base[s.key] = "";
    }
    ats["master.name"] = "Ananya Sharma";
    base["master.name"] = "Ananya Sharma";
    sheet["master.name"] = "Ananya Sharma";
    ats["master.lastSynced"] = "08/09/2026 10:00";
    ats["master.atsLink"] = "http://localhost:3100/applications/a1";
    sheet["master.atsLink"] = "http://localhost:3100/applications/a1";
    base["master.atsLink"] = "http://localhost:3100/applications/a1";
    ats["status.stage"] = "New";
    base["status.stage"] = "New";
    sheet["status.stage"] = "New";
    ats["status.formFilled"] = "No";
    base["status.formFilled"] = "No";
    sheet["status.formFilled"] = "No";

    const quiet = mergeRow(FIELD_SPECS, base, ats, sheet);
    expect(quiet.pushes.map((p) => p.key)).toEqual(["master.lastSynced"]);
    expect(quiet.pulls).toEqual([]);
    expect(quiet.changed).toBe(false);
    expect(quiet.nextValues["master.name"]).toBe("Ananya Sharma");
    expect(quiet.nextValues["master.lastSynced"]).toBe("08/09/2026 10:00");
    expect(Object.keys(quiet.nextValues).sort()).toEqual(
      FIELD_SPECS.filter((s) => s.direction !== "key" && s.direction !== "ignore").map((s) => s.key).sort(),
    );

    sheet["status.stage"] = "On Hold";
    sheet["master.recruiterNotes"] = "Call back Monday";
    const edited = mergeRow(FIELD_SPECS, base, ats, sheet);
    expect(edited.pulls.map((p) => [p.key, p.value])).toEqual([
      ["master.recruiterNotes", "Call back Monday"],
      ["status.stage", "On Hold"],
    ]);
    expect(edited.changed).toBe(true);
    expect(edited.conflicts).toEqual([]);
  });

  it("first sync of a sheet-only row pulls every non-blank cell with no conflicts when the ATS is empty", () => {
    const ats: Record<string, string> = {};
    const sheet: Record<string, string | undefined> = {
      "master.name": "Rahul Verma",
      "master.phone": "",
      "master.location": "Hyderabad",
      "status.stage": "Screening Sent",
      "status.formFilled": "No",
    };
    for (const s of FIELD_SPECS) ats[s.key] = "";
    ats["master.lastSynced"] = "08/09/2026 10:00";
    ats["master.atsLink"] = "http://localhost:3100/applications/a2";
    ats["status.stage"] = "New";
    ats["status.formFilled"] = "No";
    const r = mergeRow(FIELD_SPECS, undefined, ats, sheet);
    expect(r.pulls.map((p) => p.key)).toEqual(["master.name", "master.location", "status.stage", "status.formFilled"]);
    // "New" vs sheet "Screening Sent" is a first-sync conflict only when the ATS value is non-blank and differs.
    expect(r.conflicts.map((c) => c.key)).toEqual(["status.stage"]);
    expect(r.pushes.map((p) => p.key).sort()).toEqual(["master.atsLink", "master.lastSynced"]);
    expect(r.missingColumns).toContain("master.date");
    expect(r.missingColumns).toContain("status.phone");
    expect(r.missingColumns).not.toContain("master.aiScore");
    expect(r.nextValues["status.stage"]).toBe("Screening Sent");
    expect(r.nextValues["master.phone"]).toBe("");
  });
});

describe("hashRow", () => {
  const cells = {
    "master.name": "Ananya Sharma",
    "master.location": "Bengaluru",
    "status.stage": "New",
  };

  it("is stable, hex sha256, and only depends on the tab's own mapped cells", () => {
    const h1 = hashRow(FIELD_SPECS, "master", cells);
    const h2 = hashRow(FIELD_SPECS, "master", { ...cells, "status.stage": "Hired", "not.a.key": "x" });
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);
    expect(hashRow(FIELD_SPECS, "status", cells)).not.toBe(h1);
  });

  it("changes when any mapped cell changes and distinguishes missing from blank-but-shifted values", () => {
    const changed = hashRow(FIELD_SPECS, "master", { ...cells, "master.location": "Pune" });
    expect(changed).not.toBe(hashRow(FIELD_SPECS, "master", cells));
    const swapped = hashRow(FIELD_SPECS, "master", { "master.name": "Bengaluru", "master.location": "Ananya Sharma" });
    expect(swapped).not.toBe(hashRow(FIELD_SPECS, "master", cells));
  });

  it("is independent of key insertion order (FIELD_SPECS order is used)", () => {
    const a = hashRow(FIELD_SPECS, "master", { "master.name": "A", "master.location": "B" });
    const b = hashRow(FIELD_SPECS, "master", { "master.location": "B", "master.name": "A" });
    expect(a).toBe(b);
  });
});

describe("canSkipRow", () => {
  const sheet = { "master.name": "Ananya Sharma", "master.location": "Bengaluru" };
  const hash = hashRow(FIELD_SPECS, "master", sheet);
  const base = { "master.name": "Ananya Sharma", "master.location": "Bengaluru", "master.lastSynced": "01/09/2026 10:00" };

  it("skips when the sheet hash matches and every ATS value equals its base (Last Synced ignored)", () => {
    const ats = { "master.name": "Ananya Sharma", "master.location": "Bengaluru", "master.lastSynced": "08/09/2026 10:00" };
    expect(canSkipRow(FIELD_SPECS, "master", hash, hash, ats, base)).toBe(true);
    expect(canSkipRow(FIELD_SPECS, "master", hash, hash, { ...ats, "master.name": "ananya sharma" }, base)).toBe(true);
  });

  it("does not skip on a sheet change, an ATS change, or without a snapshot", () => {
    const ats = { "master.name": "Ananya Sharma", "master.location": "Bengaluru" };
    expect(canSkipRow(FIELD_SPECS, "master", hash, "different", ats, base)).toBe(false);
    expect(canSkipRow(FIELD_SPECS, "master", hash, hash, { ...ats, "master.location": "Pune" }, base)).toBe(false);
    expect(canSkipRow(FIELD_SPECS, "master", hash, hash, { ...ats, "master.aiScore": "80" }, base)).toBe(false);
    expect(canSkipRow(FIELD_SPECS, "master", hash, hash, ats, undefined)).toBe(false);
    expect(canSkipRow(FIELD_SPECS, "master", hash, null, ats, base)).toBe(false);
  });
});
