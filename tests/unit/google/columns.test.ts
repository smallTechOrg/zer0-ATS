import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import {
  ATS_COLUMNS,
  FIELD_SPECS,
  STATUS_VOCAB,
  type AtsSide,
  type FieldSpec,
  type Patch,
  atsCells,
  atsToCell,
  cellToPatch,
  cellsEqual,
  classifyTab,
  detectTabs,
  extractDriveFileId,
  findEmailColumn,
  findTimestampColumn,
  mergeSheetCells,
  normaliseCell,
  resolveHeaders,
  sheetCells,
  specByKey,
  stageFromCell,
  stageToCell,
} from "@/lib/google/sync/columns";
import type { ExperienceLevel, NotableProject, PipelineStage, Priority } from "@/types/prisma-json";
import { PIPELINE_STAGES } from "@/types/prisma-json";

interface Fixture {
  tabs: Record<"master" | "status" | "responses", { title: string; headers: string[]; rows: string[][] }>;
}

const fixture = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../fixtures/sheets/tracker-template.json"), "utf8"),
) as Fixture;

const TZ = "Asia/Kolkata";
const CLOCK = "2026-09-08T04:30:00.000Z"; // 08/09/2026 10:00 IST

function emptyAts(): AtsSide {
  return {
    candidate: {
      firstName: "",
      lastName: "",
      email: "x@example.com",
      phone: null,
      linkedinUrl: null,
      githubUrl: null,
      location: null,
      resumeDriveFileId: null,
      priority: null,
      nextFollowUpDate: null,
      recruiterNotes: null,
    },
    profile: {
      currentEmployer: null,
      currentTitle: null,
      totalExperienceYears: 0,
      relevantExperienceYears: null,
      experienceLevel: null,
      degree: null,
      fieldOfStudy: null,
      institution: null,
      graduationYear: null,
      cgpa: null,
      programmingLanguages: [],
      frameworksTools: [],
      skills: [],
      certifications: [],
      notableProjects: [],
    },
    application: {
      id: "app-1",
      stage: "NEW",
      appliedAt: "2026-07-07T11:48:42.000Z",
      screeningSentAt: null,
      interviewAt: null,
      formFilledAt: null,
      hasFormResponse: false,
    },
    score: null,
    jobTitle: "AI Engineer",
    appUrl: "http://localhost:3100",
    timezone: TZ,
    clock: CLOCK,
  };
}

/** Apply a pulled patch to a plain AtsSide (mirrors what pull.ts writes to the DB). */
function applyPatch(ats: AtsSide, patch: Patch): void {
  const v = patch.value;
  if (patch.entity === "Candidate") {
    const c = ats.candidate;
    switch (patch.field) {
      case "name": {
        const n = v as { firstName: string; lastName: string };
        c.firstName = n.firstName;
        c.lastName = n.lastName;
        break;
      }
      case "phone":
        c.phone = v as string | null;
        break;
      case "linkedinUrl":
        c.linkedinUrl = v as string | null;
        break;
      case "githubUrl":
        c.githubUrl = v as string | null;
        break;
      case "location":
        c.location = v as string | null;
        break;
      case "resumeDriveFileId":
        c.resumeDriveFileId = v as string | null;
        break;
      case "priority":
        c.priority = v as Priority | null;
        break;
      case "nextFollowUpDate":
        c.nextFollowUpDate = v as string | null;
        break;
      case "recruiterNotes":
        c.recruiterNotes = v as string | null;
        break;
      default:
        throw new Error(`unhandled Candidate.${patch.field}`);
    }
    return;
  }
  if (patch.entity === "CandidateProfile") {
    const p = ats.profile!;
    switch (patch.field) {
      case "currentEmployer":
        p.currentEmployer = v as string | null;
        break;
      case "currentTitle":
        p.currentTitle = v as string | null;
        break;
      case "totalExperienceYears":
        p.totalExperienceYears = v as number;
        break;
      case "relevantExperienceYears":
        p.relevantExperienceYears = v as number | null;
        break;
      case "experienceLevel":
        p.experienceLevel = v as ExperienceLevel | null;
        break;
      case "degree":
        p.degree = v as string | null;
        break;
      case "fieldOfStudy":
        p.fieldOfStudy = v as string | null;
        break;
      case "institution":
        p.institution = v as string | null;
        break;
      case "graduationYear":
        p.graduationYear = v as number | null;
        break;
      case "cgpa":
        p.cgpa = v as string | null;
        break;
      case "programmingLanguages":
        p.programmingLanguages = v as string[];
        break;
      case "frameworksTools":
        p.frameworksTools = v as string[];
        break;
      case "skills":
        p.skills = v as string[];
        break;
      case "certifications":
        p.certifications = v as string[];
        break;
      case "notableProjects":
        p.notableProjects = v as NotableProject[];
        break;
      default:
        throw new Error(`unhandled CandidateProfile.${patch.field}`);
    }
    return;
  }
  const a = ats.application;
  switch (patch.field) {
    case "appliedAt":
      a.appliedAt = v as string;
      break;
    case "screeningSentAt":
      a.screeningSentAt = v as string | null;
      break;
    case "interviewAt":
      a.interviewAt = v as string | null;
      break;
    case "stage":
      if (v !== null) a.stage = v as PipelineStage;
      break;
    case "formFilled":
      if (v === true) a.formFilledAt = a.formFilledAt ?? CLOCK;
      break;
    default:
      throw new Error(`unhandled Application.${patch.field}`);
  }
}

const masterSpecs = FIELD_SPECS.filter((s) => s.tab === "master");
const statusSpecs = FIELD_SPECS.filter((s) => s.tab === "status");

describe("FIELD_SPECS", () => {
  it("covers every row of both mapping tables with unique keys", () => {
    expect(masterSpecs.length).toBe(28 + 4);
    expect(statusSpecs.length).toBe(10);
    expect(new Set(FIELD_SPECS.map((s) => s.key)).size).toBe(FIELD_SPECS.length);
    expect(FIELD_SPECS.filter((s) => s.direction === "key").map((s) => s.key)).toEqual(["master.email", "status.email"]);
    expect(specByKey("master.status").direction).toBe("ignore");
    expect(ATS_COLUMNS).toEqual(["AI Score", "AI Score Breakdown", "ATS Link", "Last Synced"]);
    expect(masterSpecs.slice(-4).map((s) => s.header)).toEqual([...ATS_COLUMNS]);
    for (const s of masterSpecs.slice(-4)) expect(s.direction).toBe("push");
  });
});

describe("resolveHeaders", () => {
  it("finds every mapped column of the fixture master tab with zero missing", () => {
    const r = resolveHeaders(fixture.tabs.master.headers, "master");
    expect(r.missing).toEqual([]);
    for (const s of masterSpecs) {
      if (s.direction === "push" && (ATS_COLUMNS as readonly string[]).includes(s.header)) {
        expect(r.byKey[s.key]).toBeUndefined();
      } else {
        expect(r.byKey[s.key], s.key).toBeTypeOf("number");
      }
    }
    expect(r.byKey["master.date"]).toBe(0);
    expect(r.byKey["master.priority"]).toBe(27);
    expect(r.unknownHeaders).toEqual([]);
  });

  it("finds every mapped column of the fixture status tab with zero missing", () => {
    const r = resolveHeaders(fixture.tabs.status.headers, "status");
    expect(r.missing).toEqual([]);
    expect(Object.keys(r.byKey).sort()).toEqual(statusSpecs.map((s) => s.key).sort());
    expect(r.byKey["status.formFilled"]).toBe(9);
  });

  it("matches aliases, case, whitespace and prefixes; first match wins; unknown headers listed", () => {
    const headers = [
      "  name ",
      "EMAIL",
      "Phone",
      "Total   experience (in yrs)",
      "Relevant experience",
      "Experience Level (F/E/M/S)",
      "Notes",
      "Mystery Column",
      "Name",
    ];
    const r = resolveHeaders(headers, "master");
    expect(r.byKey["master.name"]).toBe(0);
    expect(r.byKey["master.email"]).toBe(1);
    expect(r.byKey["master.phone"]).toBe(2);
    expect(r.byKey["master.totalExperienceYears"]).toBe(3);
    expect(r.byKey["master.relevantExperienceYears"]).toBe(4);
    expect(r.byKey["master.experienceLevel"]).toBe(5);
    expect(r.byKey["master.recruiterNotes"]).toBe(6);
    expect(r.unknownHeaders).toEqual(["Mystery Column", "Name"]);
    expect(r.missing).toContain("master.resumeLink");
    expect(r.missing).toContain("master.date");
    expect(r.missing).not.toContain("master.aiScore");
    expect(r.missing).not.toContain("master.status");
  });

  it("reports mapped columns as missing when the header row is empty", () => {
    const r = resolveHeaders([], "status");
    expect(r.missing).toEqual(
      statusSpecs.filter((s) => s.direction !== "push").map((s) => s.key),
    );
  });
});

describe("classifyTab / detectTabs", () => {
  it("classifies each fixture tab by header", () => {
    expect(classifyTab(fixture.tabs.master.headers)).toBe("master");
    expect(classifyTab(fixture.tabs.status.headers)).toBe("status");
    expect(classifyTab(fixture.tabs.responses.headers)).toBe("responses");
    expect(classifyTab(["Foo", "Bar"])).toBeNull();
  });

  it("detects all three fixture tabs without picking a tab twice", () => {
    const tabs = [
      { title: fixture.tabs.status.title, headers: fixture.tabs.status.headers },
      { title: fixture.tabs.responses.title, headers: fixture.tabs.responses.headers },
      { title: fixture.tabs.master.title, headers: fixture.tabs.master.headers },
    ];
    expect(detectTabs(tabs)).toEqual({
      responsesTabName: "Form Responses 1",
      masterTabName: "Candidates",
      statusTabName: "Status Tracker",
      detectedBy: { master: "header", status: "header" },
    });
  });

  it("never assigns the responses tab as master/status even if its headers match", () => {
    const tabs = [
      { title: "Form Responses 1", headers: ["Timestamp", "Email address", "Recruiter Notes", "Screening Form Filled"] },
      { title: "Sheet2", headers: ["Screening Form Filled"] },
    ];
    expect(detectTabs(tabs)).toEqual({
      responsesTabName: "Form Responses 1",
      masterTabName: null,
      statusTabName: "Sheet2",
      detectedBy: { master: null, status: "header" },
    });
  });

  it("returns nulls when nothing matches", () => {
    expect(detectTabs([{ title: "Sheet1", headers: ["A", "B"] }])).toEqual({
      responsesTabName: null,
      masterTabName: null,
      statusTabName: null,
      detectedBy: { master: null, status: null },
    });
  });
});

describe("findEmailColumn / findTimestampColumn", () => {
  it("finds the responses tab columns", () => {
    expect(findEmailColumn(fixture.tabs.responses.headers)).toBe(1);
    expect(findTimestampColumn(fixture.tabs.responses.headers)).toBe(0);
    expect(findEmailColumn(fixture.tabs.master.headers)).toBe(2);
    expect(findEmailColumn(["Name", "Phone"])).toBe(-1);
    expect(findTimestampColumn(["Name"])).toBe(-1);
  });
});

describe("stage vocabulary", () => {
  it("maps every stage both ways with canonical spelling", () => {
    for (const stage of PIPELINE_STAGES) {
      expect(stageFromCell(STATUS_VOCAB[stage])).toBe(stage);
      expect(stageFromCell(STATUS_VOCAB[stage].toUpperCase())).toBe(stage);
      expect(stageToCell(stage)).toBe(STATUS_VOCAB[stage]);
    }
  });

  it("round-trips the FEEDBACK_COMPLETED stage (case-insensitive read)", () => {
    expect(STATUS_VOCAB.FEEDBACK_COMPLETED).toBe("Feedback Completed");
    expect(stageToCell("FEEDBACK_COMPLETED")).toBe("Feedback Completed");
    expect(stageFromCell("Feedback Completed")).toBe("FEEDBACK_COMPLETED");
    expect(stageFromCell("feedback completed")).toBe("FEEDBACK_COMPLETED");
    expect(stageFromCell("FEEDBACK COMPLETED")).toBe("FEEDBACK_COMPLETED");
  });

  it("reads blank as NEW, Selected/Not Selected aliases, and flags unknowns", () => {
    expect(stageFromCell("")).toBe("NEW");
    expect(stageFromCell("  ")).toBe("NEW");
    expect(stageFromCell("Selected")).toBe("HIRED");
    expect(stageFromCell("not selected")).toBe("REJECTED");
    expect(stageFromCell(" on  hold ")).toBe("ON_HOLD");
    expect(stageFromCell("Maybe")).toBe("UNKNOWN");
  });
});

describe("normaliseCell", () => {
  it("treats blank tokens as empty except for notes", () => {
    for (const t of ["", "-", "NA", "n/a", "Not Provided", "No Attachment", "  N/A  "]) {
      expect(normaliseCell(specByKey("master.phone"), t)).toBe("");
      expect(normaliseCell(specByKey("master.resumeLink"), t)).toBe("");
    }
    expect(normaliseCell(specByKey("master.recruiterNotes"), "NA")).toBe("NA");
    expect(normaliseCell(specByKey("master.recruiterNotes"), "line one  \r\n  line two")).toBe("line one\nline two");
    expect(normaliseCell(specByKey("master.phone"), undefined)).toBe("");
  });

  it("renders canonical toSheet forms", () => {
    expect(normaliseCell(specByKey("master.nextFollowUpDate"), "25/08/26")).toBe("25/08/2026");
    expect(normaliseCell(specByKey("status.appliedDate"), "07/07/2026 17:18:42")).toBe("07/07/2026");
    expect(normaliseCell(specByKey("status.interviewDate"), "12/9/2026 15:30:45")).toBe("12/09/2026 15:30");
    expect(normaliseCell(specByKey("status.interviewDate"), "12/09/2026")).toBe("12/09/2026 00:00");
    expect(normaliseCell(specByKey("master.skills"), "NLP; nlp | Docker ,MLOps")).toBe("NLP, Docker, MLOps");
    expect(normaliseCell(specByKey("status.stage"), "selected")).toBe("Hired");
    expect(normaliseCell(specByKey("status.stage"), "Nonsense")).toBe("Nonsense");
    expect(normaliseCell(specByKey("master.priority"), "HIGH")).toBe("High");
    expect(normaliseCell(specByKey("master.experienceLevel"), "Lead / Principal")).toBe("Lead");
    expect(normaliseCell(specByKey("master.experienceLevel"), "mid level")).toBe("Mid-level");
    expect(normaliseCell(specByKey("master.totalExperienceYears"), "4.56")).toBe("4.6");
    expect(normaliseCell(specByKey("master.totalExperienceYears"), "7.0")).toBe("7");
    expect(normaliseCell(specByKey("master.graduationYear"), "May 2021")).toBe("2021");
    expect(normaliseCell(specByKey("master.graduationYear"), "1899")).toBe("");
    expect(normaliseCell(specByKey("master.resumeLink"), "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz010000")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz010000");
    expect(normaliseCell(specByKey("master.resumeLink"), "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz020000/view?usp=sharing")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz020000");
    expect(normaliseCell(specByKey("master.resumeLink"), "https://example.com/cv.pdf")).toBe("https://example.com/cv.pdf");
    expect(normaliseCell(specByKey("status.formFilled"), "Y")).toBe("Yes");
    expect(normaliseCell(specByKey("status.formFilled"), "FALSE")).toBe("No");
    expect(normaliseCell(specByKey("master.name"), "  ananya   sharma ")).toBe("ananya sharma");
    expect(normaliseCell(specByKey("master.email"), " Ananya.Sharma@Example.com ")).toBe("ananya.sharma@example.com");
    expect(normaliseCell(specByKey("master.notableProjects"), "RAG bot — v2\nFraud model; RAG bot")).toBe("RAG bot — v2; Fraud model");
  });

  it("extractDriveFileId handles link shapes and bare ids", () => {
    expect(extractDriveFileId("1AbCdEfGhIjKlMnOpQrStUvWxYz010000")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz010000");
    expect(extractDriveFileId("https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz010000/edit")).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz010000");
    expect(extractDriveFileId("https://example.com/x")).toBeNull();
    expect(extractDriveFileId("")).toBeNull();
  });
});

describe("cellsEqual", () => {
  const eq = (key: string, a: string, b: string): boolean => cellsEqual(specByKey(key), a, b);
  it("applies the per-kind equality rules", () => {
    expect(eq("master.name", "Ananya Sharma", "ananya SHARMA")).toBe(true);
    expect(eq("master.phone", "+91 98450 12345", "+91-98450-12345")).toBe(true);
    expect(eq("master.phone", "+91 98450 12345", "+91 98450 12346")).toBe(false);
    expect(eq("master.linkedinUrl", "https://www.linkedin.com/in/x/", "linkedin.com/in/x")).toBe(true);
    expect(eq("master.totalExperienceYears", "4.5", "4.52")).toBe(true);
    expect(eq("master.totalExperienceYears", "4.5", "4.6")).toBe(false);
    expect(eq("master.skills", "NLP, MLOps", "mlops, nlp")).toBe(true);
    expect(eq("master.skills", "NLP, MLOps", "NLP")).toBe(false);
    expect(eq("master.notableProjects", "A — x; B", "b; a")).toBe(true);
    expect(eq("master.nextFollowUpDate", "25/08/26", "25/08/2026")).toBe(true);
    expect(eq("master.nextFollowUpDate", "25/08/2026", "26/08/2026")).toBe(false);
    expect(eq("status.interviewDate", "12/09/2026 15:30", "12/9/2026 15:30:59")).toBe(true);
    expect(eq("status.interviewDate", "12/09/2026 15:30", "12/09/2026 15:31")).toBe(false);
    expect(eq("status.interviewDate", "12/09/2026", "12/09/2026 00:00")).toBe(true);
    expect(eq("master.resumeLink", "1AbCdEfGhIjKlMnOpQrStUvWxYz010000", "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz010000")).toBe(true);
    expect(eq("status.stage", "", "New")).toBe(true);
    expect(eq("status.stage", "Selected", "Hired")).toBe(true);
    expect(eq("status.stage", "Hired", "Rejected")).toBe(false);
    expect(eq("master.priority", "high", "High")).toBe(true);
    expect(eq("master.experienceLevel", "Lead / Principal", "Lead")).toBe(true);
    expect(eq("status.formFilled", "Y", "Yes")).toBe(true);
    expect(eq("master.location", "Pune", "pune")).toBe(false);
    expect(eq("master.location", " Pune  ", "Pune")).toBe(true);
    expect(eq("master.recruiterNotes", "a\r\nb", "a\nb")).toBe(true);
  });
});

describe("atsToCell", () => {
  it("renders every ATS-side field in toSheet form", () => {
    const ats = emptyAts();
    ats.candidate.firstName = "Ananya";
    ats.candidate.lastName = "Sharma";
    ats.candidate.resumeDriveFileId = "1AbCdEfGhIjKlMnOpQrStUvWxYz010000";
    ats.application.stage = "SHORTLISTED";
    ats.application.interviewAt = "2026-09-12T10:00:00.000Z";
    ats.application.hasFormResponse = true;
    ats.score = { total: 81.6, skillsScore: 80, experienceScore: 100, educationScore: 60, relevanceScore: 72.4 };
    ats.profile!.totalExperienceYears = 4.5;
    ats.profile!.notableProjects = [{ name: "RAG bot", description: "v2", url: null }, { name: "Fraud", description: null, url: null }];
    const cells = atsCells(FIELD_SPECS, ats);
    expect(cells["master.name"]).toBe("Ananya Sharma");
    expect(cells["status.name"]).toBe("Ananya Sharma");
    expect(cells["master.email"]).toBe("x@example.com");
    expect(cells["master.resumeLink"]).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz010000");
    expect(cells["status.resumeLink"]).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz010000");
    expect(cells["master.date"]).toBe("07/07/2026");
    expect(cells["status.appliedDate"]).toBe("07/07/2026");
    expect(cells["status.interviewDate"]).toBe("12/09/2026 15:30");
    expect(cells["status.screeningSentDate"]).toBe("");
    expect(cells["status.stage"]).toBe("Shortlisted");
    expect(cells["status.formFilled"]).toBe("Yes");
    expect(cells["master.aiScore"]).toBe("82");
    expect(cells["master.aiScoreBreakdown"]).toBe("skills 80 / exp 100 / edu 60 / rel 72");
    expect(cells["master.atsLink"]).toBe("http://localhost:3100/applications/app-1");
    expect(cells["master.lastSynced"]).toBe("08/09/2026 10:00");
    expect(cells["master.position"]).toBe("AI Engineer");
    expect(cells["master.totalExperienceYears"]).toBe("4.5");
    expect(cells["master.relevantExperienceYears"]).toBe("");
    expect(cells["master.notableProjects"]).toBe("RAG bot — v2; Fraud");
    expect(cells["master.status"]).toBe("");
  });

  it("renders blanks when there is no profile or score", () => {
    const ats = emptyAts();
    ats.profile = null;
    expect(atsToCell(specByKey("master.totalExperienceYears"), ats)).toBe("");
    expect(atsToCell(specByKey("master.skills"), ats)).toBe("");
    expect(atsToCell(specByKey("master.aiScore"), ats)).toBe("");
    expect(atsToCell(specByKey("master.aiScoreBreakdown"), ats)).toBe("");
    expect(atsToCell(specByKey("status.formFilled"), ats)).toBe("No");
  });
});

describe("cellToPatch", () => {
  it("returns null for push/key/ignore/position fields", () => {
    expect(cellToPatch(specByKey("master.email"), "a@b.c")).toBeNull();
    expect(cellToPatch(specByKey("master.status"), "Hired")).toBeNull();
    expect(cellToPatch(specByKey("status.name"), "X")).toBeNull();
    expect(cellToPatch(specByKey("master.aiScore"), "80")).toBeNull();
    expect(cellToPatch(specByKey("master.position"), "AI Engineer")).toBeNull();
  });

  it("produces typed patches for each kind", () => {
    expect(cellToPatch(specByKey("master.name"), "Sai Krishna V")).toEqual({
      entity: "Candidate",
      field: "name",
      value: { firstName: "Sai", lastName: "Krishna V" },
    });
    expect(cellToPatch(specByKey("master.phone"), "")).toEqual({ entity: "Candidate", field: "phone", value: null });
    expect(cellToPatch(specByKey("master.phone"), "Not Provided")).toEqual({ entity: "Candidate", field: "phone", value: null });
    expect(cellToPatch(specByKey("master.degree"), "M.Tech")).toEqual({
      entity: "CandidateProfile",
      field: "degree",
      value: "M.Tech",
      extra: { educationLevel: "MASTER" },
    });
    expect(cellToPatch(specByKey("master.degree"), "PhD")?.extra).toEqual({ educationLevel: "PHD" });
    expect(cellToPatch(specByKey("master.degree"), "B.E")?.extra).toEqual({ educationLevel: "BACHELOR" });
    expect(cellToPatch(specByKey("master.degree"), "Diploma")?.extra).toEqual({ educationLevel: "ASSOCIATE" });
    expect(cellToPatch(specByKey("master.degree"), "12th")?.extra).toEqual({ educationLevel: "NONE" });
    expect(cellToPatch(specByKey("master.experienceLevel"), "Senior")).toEqual({ entity: "CandidateProfile", field: "experienceLevel", value: "SENIOR" });
    const unknownLevel = cellToPatch(specByKey("master.experienceLevel"), "Wizard")!;
    expect(unknownLevel.value).toBeNull();
    expect(unknownLevel.error).toMatch(/Wizard/);
    expect(cellToPatch(specByKey("master.experienceLevel"), "")).toEqual({ entity: "CandidateProfile", field: "experienceLevel", value: null });
    expect(cellToPatch(specByKey("master.totalExperienceYears"), "")?.value).toBe(0);
    expect(cellToPatch(specByKey("master.relevantExperienceYears"), "")?.value).toBeNull();
    expect(cellToPatch(specByKey("master.relevantExperienceYears"), "4.5")?.value).toBe(4.5);
    expect(cellToPatch(specByKey("master.graduationYear"), "2021")?.value).toBe(2021);
    expect(cellToPatch(specByKey("master.graduationYear"), "soon")?.value).toBeNull();
    expect(cellToPatch(specByKey("master.skills"), "NLP, MLOps; Docker")?.value).toEqual(["NLP", "MLOps", "Docker"]);
    expect(cellToPatch(specByKey("master.skills"), "")?.value).toEqual([]);
    expect(cellToPatch(specByKey("master.notableProjects"), "RAG bot — v2\nFraud")?.value).toEqual([
      { name: "RAG bot", description: "v2", url: null },
      { name: "Fraud", description: null, url: null },
    ]);
    expect(cellToPatch(specByKey("master.nextFollowUpDate"), "25/08/26", { timezone: TZ })?.value).toBe("2026-08-24T18:30:00.000Z");
    expect(cellToPatch(specByKey("master.nextFollowUpDate"), "")?.value).toBeNull();
    expect(cellToPatch(specByKey("master.nextFollowUpDate"), "someday")?.error).toMatch(/someday/);
    expect(cellToPatch(specByKey("master.priority"), "high")?.value).toBe("HIGH");
    expect(cellToPatch(specByKey("master.priority"), "urgent")?.error).toBeDefined();
    expect(cellToPatch(specByKey("master.resumeLink"), "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz010000")?.value).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz010000");
    expect(cellToPatch(specByKey("master.resumeLink"), "No Attachment")?.value).toBeNull();
    const nonDrive = cellToPatch(specByKey("master.resumeLink"), "https://example.com/cv.pdf")!;
    expect(nonDrive.value).toBeNull();
    expect(nonDrive.extra).toEqual({ resumeUrl: "https://example.com/cv.pdf" });
    expect(nonDrive.error).toBeDefined();
    expect(cellToPatch(specByKey("master.recruiterNotes"), "a\r\n b ")?.value).toBe("a\nb");
    expect(cellToPatch(specByKey("master.date"), "07/07/2026 17:18:42", { timezone: TZ })).toEqual({
      entity: "Application",
      field: "appliedAt",
      value: "2026-07-07T11:48:42.000Z",
    });
    expect(cellToPatch(specByKey("status.stage"), "")?.value).toBe("NEW");
    expect(cellToPatch(specByKey("status.stage"), "On Hold")?.value).toBe("ON_HOLD");
    expect(cellToPatch(specByKey("status.stage"), "Selected")?.value).toBe("HIRED");
    const badStage = cellToPatch(specByKey("status.stage"), "Maybe")!;
    expect(badStage.value).toBeNull();
    expect(badStage.error).toMatch(/Maybe/);
    expect(cellToPatch(specByKey("status.formFilled"), "Yes")?.value).toBe(true);
    expect(cellToPatch(specByKey("status.formFilled"), "")?.value).toBe(false);
    expect(cellToPatch(specByKey("status.interviewDate"), "12/09/2026 15:30", { timezone: TZ })?.value).toBe("2026-09-12T10:00:00.000Z");
    expect(cellToPatch(specByKey("status.screeningSentDate"), "")?.value).toBeNull();
  });
});

describe("sheetCells / mergeSheetCells", () => {
  it("normalises every mapped column and marks missing columns undefined", () => {
    const resolved = resolveHeaders(fixture.tabs.master.headers, "master");
    const row = fixture.tabs.master.rows[1]!; // Rahul Verma: Not Provided phone, /file/d/ link
    const cells = sheetCells(FIELD_SPECS, resolved, row, "master", { timezone: TZ });
    expect(cells["master.phone"]).toBe("");
    expect(cells["master.resumeLink"]).toBe("1AbCdEfGhIjKlMnOpQrStUvWxYz020000");
    expect(cells["master.aiScore"]).toBeUndefined();
    expect("status.stage" in cells).toBe(false);

    const statusResolved = resolveHeaders(fixture.tabs.status.headers, "status");
    const statusRow = fixture.tabs.status.rows[3]!; // Test Candidate: blank Status
    const sc = sheetCells(FIELD_SPECS, statusResolved, statusRow, "status", { timezone: TZ });
    expect(sc["status.stage"]).toBe("");
    expect(sc["status.email"]).toBe("test.candidate@example.com");

    const merged = mergeSheetCells(cells, sc);
    expect(merged["master.name"]).toBe("Rahul Verma");
    expect(merged["status.email"]).toBe("test.candidate@example.com");
    const noStatus = mergeSheetCells(cells, undefined);
    expect(noStatus["status.stage"]).toBeUndefined();
  });
});

describe("fixture round-trip: cellToPatch → atsToCell", () => {
  const masterResolved = resolveHeaders(fixture.tabs.master.headers, "master");
  const statusResolved = resolveHeaders(fixture.tabs.status.headers, "status");
  const statusByEmail = new Map<string, string[]>();
  for (const row of fixture.tabs.status.rows) {
    statusByEmail.set(row[statusResolved.byKey["status.email"]!]!.trim().toLowerCase(), row);
  }
  const bothSpecs = FIELD_SPECS.filter((s) => s.direction === "both");

  it.each(fixture.tabs.master.rows.map((row, i) => [i + 2, row[1], row] as const))(
    "row %i (%s) round-trips every `both` column",
    (_rowIndex, _name, row) => {
      const email = row[masterResolved.byKey["master.email"]!]!.trim().toLowerCase();
      const master = sheetCells(FIELD_SPECS, masterResolved, row, "master", { timezone: TZ });
      const statusRow = statusByEmail.get(email);
      const status = statusRow ? sheetCells(FIELD_SPECS, statusResolved, statusRow, "status", { timezone: TZ }) : undefined;
      const cells = mergeSheetCells(master, status);

      const ats = emptyAts();
      ats.candidate.email = email;
      for (const spec of bothSpecs) {
        const cell = cells[spec.key];
        if (cell === undefined) continue;
        const patch = cellToPatch(spec, cell, { timezone: TZ });
        expect(patch, spec.key).not.toBeNull();
        expect(patch!.error, `${spec.key}: ${cell}`).toBeUndefined();
        applyPatch(ats, patch!);
      }
      for (const spec of bothSpecs) {
        const cell = cells[spec.key];
        if (cell === undefined) continue;
        const rendered = atsToCell(spec, ats);
        expect(cellsEqual(spec, rendered, cell), `${spec.key} for ${email}`).toBe(true);
        // A blank Status cell reads as NEW and is written back as the canonical "New"
        // (spec: blank → New); every other cell must round-trip byte-for-byte.
        if (spec.kind === "stage" && cell === "") expect(rendered).toBe("New");
        else expect(rendered, `${spec.key} for ${email}`).toBe(cell);
      }
    },
  );

  it("fixture special rows are where the tests expect them", () => {
    const rows = fixture.tabs.master.rows;
    expect(rows[0]![0]).toBe("07/07/2026 17:18:42");
    expect(rows[0]![4]).toContain("open?id=");
    expect(rows[1]![3]).toBe("Not Provided");
    expect(rows[1]![4]).toContain("/file/d/");
    expect(rows[2]![4]).toBe("No Attachment");
    expect(rows[2]![26]).toBe("25/08/26");
    expect(rows[3]![2]).toBe("test.candidate@example.com");
    expect(fixture.tabs.status.rows[3]![5]).toBe("");
    expect(fixture.tabs.status.rows[4]![5]).toBe("On Hold");
    expect(fixture.tabs.status.rows[9]![5]).toBe("Selected");
    const masterEmails = new Set(rows.map((r) => r[2]));
    const missing = fixture.tabs.responses.rows.filter((r) => !masterEmails.has(r[1]!));
    expect(missing.map((r) => r[1])).toEqual(["unknown.person@example.com"]);
    expect(fixture.tabs.responses.rows.some((r) => r[1] === "test.candidate@example.com")).toBe(true);
    expect(fixture.tabs.responses.headers.some((h) => /startup|build/i.test(h))).toBe(true);
    expect(rows.length).toBe(12);
    expect(fixture.tabs.status.rows.length).toBe(10);
    expect(fixture.tabs.responses.rows.length).toBe(8);
  });
});

// Type-level guard: FieldSpec stays a plain data shape.
const _typeCheck: FieldSpec = FIELD_SPECS[0]!;
void _typeCheck;
