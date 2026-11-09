import { describe, it, expect } from "vitest";
import {
  type DriveFileLite,
  matchResumeFile,
  pickNewest,
  stripResumeSuffixes,
  unmatchedResumeFiles,
} from "@/lib/google/sync/resumes";

function file(id: string, name: string, modifiedTime: string): DriveFileLite {
  return { id, name, mimeType: "application/pdf", modifiedTime, webViewLink: `https://drive.google.com/file/d/${id}/view` };
}

const files: DriveFileLite[] = [
  file("f-test-0", "Test Candidate - Resume.pdf", "2026-08-01T10:00:00Z"),
  file("f-test-1", "Test Candidate - Resume (1).pdf", "2026-08-05T10:00:00Z"),
  file("f-ananya", "Ananya Sharma Resume.docx", "2026-07-01T10:00:00Z"),
  file("f-rahul", "rahul_verma_cv (2).pdf", "2026-07-02T10:00:00Z"),
  file("f-priya-a", "Priya - Resume.pdf", "2026-07-03T10:00:00Z"),
  file("f-priya-b", "Priya Nair CV.pdf", "2026-07-04T10:00:00Z"),
  file("f-meera", "Meera.pdf", "2026-07-05T10:00:00Z"),
  file("f-stray", "JD - AI Engineer.pdf", "2026-07-06T10:00:00Z"),
];

describe("stripResumeSuffixes", () => {
  it("removes the extension and (n) copy suffixes", () => {
    expect(stripResumeSuffixes("Test Candidate - Resume (1).pdf")).toBe("Test Candidate - Resume");
    expect(stripResumeSuffixes("a (2) (3).docx")).toBe("a");
    expect(stripResumeSuffixes("no-extension")).toBe("no-extension");
    expect(stripResumeSuffixes(" x.PDF ")).toBe("x");
  });
});

describe("pickNewest", () => {
  it("returns the file with the latest modifiedTime, null for empty", () => {
    expect(pickNewest(files)?.id).toBe("f-test-1");
    expect(pickNewest([])).toBeNull();
    expect(pickNewest([files[2]!, files[3]!])?.id).toBe("f-rahul");
  });
});

describe("matchResumeFile", () => {
  it("prefers the Resume Link file id when the file is in the folder", () => {
    // A link whose id is not in the folder falls back to name matching.
    const m = matchResumeFile(files, { firstName: "Test", lastName: "Candidate" }, "https://drive.google.com/file/d/f-test-0000000000000000/view");
    expect(m?.via).toBe("name");
    expect(m?.fileId).toBe("f-test-1");
    const longFiles = [file("1AbCdEfGhIjKlMnOpQrStUvWxYz010000", "Someone Else.pdf", "2026-01-01T00:00:00Z"), ...files];
    const linked = matchResumeFile(longFiles, { firstName: "Test", lastName: "Candidate" }, "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz010000");
    expect(linked).toEqual({ fileId: "1AbCdEfGhIjKlMnOpQrStUvWxYz010000", file: longFiles[0], via: "link", duplicatesSkipped: 0 });
  });

  it("falls back to name matching and picks the newest (1) copy, counting duplicates", () => {
    const m = matchResumeFile(files, { firstName: "Test", lastName: "Candidate" });
    expect(m).toEqual({ fileId: "f-test-1", file: files[1], via: "name", duplicatesSkipped: 1 });
    expect(matchResumeFile(files, { firstName: "Test", lastName: "Candidate" }, "No Attachment")?.fileId).toBe("f-test-1");
  });

  it("matches underscores, mixed case and extra words", () => {
    expect(matchResumeFile(files, { firstName: "Rahul", lastName: "Verma" })?.fileId).toBe("f-rahul");
    expect(matchResumeFile(files, { firstName: "ananya", lastName: "SHARMA" })?.fileId).toBe("f-ananya");
  });

  it("requires uniqueness when the candidate has no last name", () => {
    // "Priya" alone matches two distinct base names → ambiguous → null.
    expect(matchResumeFile(files, { firstName: "Priya", lastName: "" })).toBeNull();
    // "Meera" alone matches exactly one base name → matched.
    expect(matchResumeFile(files, { firstName: "Meera", lastName: "" })?.fileId).toBe("f-meera");
    // Full name still matches even when the first name is shared.
    expect(matchResumeFile(files, { firstName: "Priya", lastName: "Nair" })?.fileId).toBe("f-priya-b");
  });

  it("returns null when nothing matches, and the linked id alone when the link points outside the folder", () => {
    expect(matchResumeFile(files, { firstName: "Nobody", lastName: "Known" })).toBeNull();
    expect(matchResumeFile(files, { firstName: "", lastName: "" })).toBeNull();
    const outside = matchResumeFile(files, { firstName: "Nobody", lastName: "Known" }, "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz999999");
    expect(outside).toEqual({ fileId: "1AbCdEfGhIjKlMnOpQrStUvWxYz999999", file: null, via: "link", duplicatesSkipped: 0 });
  });
});

describe("unmatchedResumeFiles", () => {
  it("lists files that match no candidate or are ambiguous", () => {
    const candidates = [
      { id: "c1", firstName: "Test", lastName: "Candidate" },
      { id: "c2", firstName: "Ananya", lastName: "Sharma" },
      { id: "c3", firstName: "Priya", lastName: "Nair" },
      { id: "c4", firstName: "Priya", lastName: "" },
    ];
    const unmatched = unmatchedResumeFiles(files, candidates).map((f) => f.id);
    // "Priya Nair CV.pdf" matches Priya Nair uniquely (the bare "Priya" candidate is
    // excluded because its first name is shared); "Priya - Resume.pdf" stays unmatched.
    expect(unmatched).toEqual(["f-rahul", "f-priya-a", "f-meera", "f-stray"]);
  });
});
