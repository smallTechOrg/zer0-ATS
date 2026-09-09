import { describe, it, expect } from "vitest";
import { specByKey, DEFAULT_TIMEZONE, type CellContext } from "@/lib/google/sync/columns";
import { refreshPushes, type RefreshInput } from "@/lib/google/sync/push";

/**
 * Regression coverage for the push-scope narrowing: only the ATS-computed
 * append columns (AI Score / AI Score Breakdown / ATS Link / Last Synced)
 * may overwrite a cell in an EXISTING sheet row. Every other `both`-direction
 * field is pull-only for existing rows, even though `mergeRow()` would
 * normally compute a push for it.
 */

const cc: CellContext = { timezone: DEFAULT_TIMEZONE };

function baseInput(overrides: Partial<RefreshInput> = {}): RefreshInput {
  return {
    fresh: {},
    next: {},
    sheet: {},
    erroredKeys: new Set(),
    scored: false,
    hasMasterRow: true,
    hasStatusRow: true,
    mergePushKeys: new Set(),
    ctx: cc,
    ...overrides,
  };
}

describe("refreshPushes (push scope narrowing to ATS-computed columns)", () => {
  it("does NOT plan a cell for a non-ATS `both` field that changed ATS-side on an existing row", () => {
    const spec = specByKey("master.priority");
    expect(spec.direction).toBe("both");
    const out = refreshPushes(
      baseInput({
        fresh: { "master.priority": "High" },
        next: { "master.priority": "Low" },
        sheet: { "master.priority": "Low" },
      }),
    );
    expect(out.find((p) => p.key === "master.priority")).toBeUndefined();
    expect(out).toEqual([]);
  });

  it("does NOT plan a cell for Recruiter Notes (another `both` field) changing on an existing row", () => {
    const spec = specByKey("master.recruiterNotes");
    expect(spec.direction).toBe("both");
    const out = refreshPushes(
      baseInput({
        fresh: { "master.recruiterNotes": "Call back Monday" },
        next: { "master.recruiterNotes": "" },
        sheet: { "master.recruiterNotes": "" },
      }),
    );
    expect(out).toEqual([]);
  });

  it("DOES plan a cell for AI Score changing on an existing row", () => {
    const out = refreshPushes(
      baseInput({
        fresh: { "master.aiScore": "85" },
        next: { "master.aiScore": "80" },
        sheet: { "master.aiScore": "80" },
      }),
    );
    expect(out).toEqual([{ key: "master.aiScore", value: "85" }]);
  });

  it("DOES plan a cell for ATS Link when the sheet cell is blank", () => {
    const out = refreshPushes(
      baseInput({
        fresh: { "master.atsLink": "http://localhost:3100/applications/a1" },
        next: {},
        sheet: { "master.atsLink": "" },
      }),
    );
    expect(out).toEqual([{ key: "master.atsLink", value: "http://localhost:3100/applications/a1" }]);
  });

  it("DOES plan a cell for Last Synced-adjacent AI Score Breakdown changing on an existing row", () => {
    const out = refreshPushes(
      baseInput({
        fresh: { "master.aiScoreBreakdown": "New breakdown text" },
        next: { "master.aiScoreBreakdown": "Old breakdown text" },
        sheet: { "master.aiScoreBreakdown": "Old breakdown text" },
      }),
    );
    expect(out).toEqual([{ key: "master.aiScoreBreakdown", value: "New breakdown text" }]);
  });

  it("never plans master.lastSynced itself (caller adds it separately)", () => {
    const out = refreshPushes(
      baseInput({
        fresh: { "master.lastSynced": "08/09/2026 10:00" },
        next: { "master.lastSynced": "01/09/2026 10:00" },
        sheet: { "master.lastSynced": "01/09/2026 10:00" },
      }),
    );
    expect(out).toEqual([]);
  });
});
