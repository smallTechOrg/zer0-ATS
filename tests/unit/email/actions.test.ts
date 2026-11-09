import { describe, it, expect } from "vitest";
import { checkEligibility, resolveEmailType } from "@/lib/email/actions";
import { formatInterviewDateTime } from "@/lib/email/send-email";
import {
  DEFAULT_TEMPLATES,
  REQUIRED_VARIABLES,
  SIGN_OFF,
  TEMPLATE_VARIABLES,
} from "@/lib/email/default-templates";
import { EMAIL_ACTIONS, EMAIL_TYPES, PIPELINE_STAGES, type PipelineStage } from "@/types/prisma-json";

describe("resolveEmailType", () => {
  it("REJECTION picks POST_INTERVIEW when the candidate was interviewed", () => {
    expect(resolveEmailType("REJECTION", { wasInterviewed: true })).toBe("REJECTION_POST_INTERVIEW");
  });

  it("REJECTION picks PRE_INTERVIEW otherwise", () => {
    expect(resolveEmailType("REJECTION", { wasInterviewed: false })).toBe("REJECTION_PRE_INTERVIEW");
  });

  it("other actions map 1:1 regardless of interview status", () => {
    for (const action of EMAIL_ACTIONS.filter((a) => a !== "REJECTION")) {
      expect(resolveEmailType(action, { wasInterviewed: true })).toBe(action);
      expect(resolveEmailType(action, { wasInterviewed: false })).toBe(action);
    }
  });
});

describe("checkEligibility", () => {
  const nonTerminal = PIPELINE_STAGES.filter((s) => s !== "HIRED" && s !== "REJECTED");

  it("SCREENING: NEW and SCREENING_SENT only; force does not widen it", () => {
    expect(checkEligibility("SCREENING", "NEW")).toEqual({ ok: true });
    expect(checkEligibility("SCREENING", "SCREENING_SENT")).toEqual({ ok: true });
    const r = checkEligibility("SCREENING", "FORM_FILLED");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("STAGE_NOT_ELIGIBLE");
    expect(checkEligibility("SCREENING", "FORM_FILLED", true).ok).toBe(false);
  });

  it("SHORTLIST: SHORTLISTED, or any non-terminal with force", () => {
    expect(checkEligibility("SHORTLIST", "SHORTLISTED")).toEqual({ ok: true });
    const r = checkEligibility("SHORTLIST", "NEW");
    expect(r).toMatchObject({ ok: false, code: "STAGE_NOT_ELIGIBLE" });
    for (const s of nonTerminal) {
      expect(checkEligibility("SHORTLIST", s, true)).toEqual({ ok: true });
    }
  });

  it("FORM_REMINDER: SCREENING_SENT, or any non-terminal with force", () => {
    expect(checkEligibility("FORM_REMINDER", "SCREENING_SENT")).toEqual({ ok: true });
    expect(checkEligibility("FORM_REMINDER", "FORM_FILLED")).toMatchObject({
      ok: false,
      code: "STAGE_NOT_ELIGIBLE",
    });
    expect(checkEligibility("FORM_REMINDER", "FORM_FILLED", true)).toEqual({ ok: true });
  });

  it("INTERVIEW_REMINDER: INTERVIEW_SCHEDULED only", () => {
    expect(checkEligibility("INTERVIEW_REMINDER", "INTERVIEW_SCHEDULED")).toEqual({ ok: true });
    expect(checkEligibility("INTERVIEW_REMINDER", "SHORTLISTED")).toMatchObject({
      ok: false,
      code: "STAGE_NOT_ELIGIBLE",
    });
    expect(checkEligibility("INTERVIEW_REMINDER", "SHORTLISTED", true).ok).toBe(false);
  });

  it("REJECTION: any non-terminal, plus REJECTED for re-send", () => {
    for (const s of nonTerminal) {
      expect(checkEligibility("REJECTION", s)).toEqual({ ok: true });
    }
    expect(checkEligibility("REJECTION", "REJECTED")).toEqual({ ok: true });
  });

  it("HIRED is terminal for every action, even with force", () => {
    for (const action of EMAIL_ACTIONS) {
      expect(checkEligibility(action, "HIRED", true)).toMatchObject({ ok: false, code: "TERMINAL_STAGE" });
    }
  });

  it("REJECTED refuses every action except REJECTION", () => {
    for (const action of EMAIL_ACTIONS.filter((a) => a !== "REJECTION")) {
      expect(checkEligibility(action, "REJECTED" as PipelineStage, true)).toMatchObject({
        ok: false,
        code: "TERMINAL_STAGE",
      });
    }
  });
});

describe("formatInterviewDateTime", () => {
  it("formats as 'EEE, d MMM yyyy at h:mm a zzz' in the org timezone", () => {
    // 2026-09-15T09:00:00Z == 14:30 IST
    const d = new Date("2026-09-15T09:00:00Z");
    const out = formatInterviewDateTime(d, "Asia/Kolkata");
    expect(out).toMatch(/^Tue, 15 Sep 2026 at 2:30 pm (GMT\+5:30|IST)$/);
  });

  it("respects a different timezone", () => {
    const d = new Date("2026-09-15T09:00:00Z");
    const out = formatInterviewDateTime(d, "UTC");
    expect(out).toMatch(/^Tue, 15 Sep 2026 at 9:00 am (UTC|GMT)$/);
  });

  it("falls back to the default timezone when the zone is invalid", () => {
    const d = new Date("2026-09-15T09:00:00Z");
    expect(formatInterviewDateTime(d, "Not/AZone")).toContain("2:30 pm");
  });
});

describe("DEFAULT_TEMPLATES", () => {
  it("covers all six EmailTypes exactly once", () => {
    expect(DEFAULT_TEMPLATES.map((t) => t.type).sort()).toEqual([...EMAIL_TYPES].sort());
  });

  it("every body ends with the exact sign-off block", () => {
    for (const t of DEFAULT_TEMPLATES) {
      expect(t.body.endsWith(SIGN_OFF)).toBe(true);
    }
  });

  it("every default contains its required variables", () => {
    for (const t of DEFAULT_TEMPLATES) {
      for (const v of REQUIRED_VARIABLES[t.type]) {
        expect(`${t.subject}${t.body}`).toContain(`{{${v}}}`);
      }
    }
  });

  it("only uses the seven known variables", () => {
    const known = new Set<string>(TEMPLATE_VARIABLES);
    for (const t of DEFAULT_TEMPLATES) {
      const used = [...`${t.subject}${t.body}`.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
      for (const u of used) expect(known.has(u)).toBe(true);
    }
  });
});
