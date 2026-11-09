import { describe, it, expect } from "vitest";
import {
  isDriveLinked,
  isSyncReady,
  jobDriveLinks,
  lastSyncSummaryFromReport,
  type JobSyncFields,
} from "@/lib/google/job-sync-state";

function job(overrides: Partial<JobSyncFields> = {}): JobSyncFields {
  return {
    driveFolderId: null,
    resumesFolderId: null,
    submissionsFolderId: null,
    feedbacksFolderId: null,
    jdDocId: null,
    trackerSheetId: null,
    masterTabName: null,
    statusTabName: null,
    responsesTabName: null,
    ...overrides,
  };
}

const LINKED = {
  driveFolderId: "folder-1",
  resumesFolderId: "res-1",
  submissionsFolderId: "sub-1",
  feedbacksFolderId: "fb-1",
};

describe("isDriveLinked", () => {
  it("is false for a bare job", () => {
    expect(isDriveLinked(job())).toBe(false);
  });
  it("requires the root folder AND all three subfolders", () => {
    expect(isDriveLinked(job({ driveFolderId: "f" }))).toBe(false);
    expect(isDriveLinked(job({ ...LINKED, feedbacksFolderId: null }))).toBe(false);
    expect(isDriveLinked(job(LINKED))).toBe(true);
  });
});

describe("isSyncReady", () => {
  it("is false when Drive-linked but the sheet is not configured", () => {
    expect(isSyncReady(job(LINKED))).toBe(false);
    expect(isSyncReady(job({ ...LINKED, trackerSheetId: "s", masterTabName: "Master" }))).toBe(false);
  });
  it("is false when the sheet is configured but Drive is not linked", () => {
    expect(isSyncReady(job({ trackerSheetId: "s", masterTabName: "Master", statusTabName: "Status" }))).toBe(false);
  });
  it("is true with folders + sheet + master + status; responsesTabName is optional", () => {
    expect(isSyncReady(job({ ...LINKED, trackerSheetId: "s", masterTabName: "Master", statusTabName: "Status" }))).toBe(
      true
    );
  });
});

describe("jobDriveLinks", () => {
  it("returns all nulls for an unlinked job", () => {
    expect(jobDriveLinks(job())).toEqual({
      folder: null,
      resumes: null,
      submissions: null,
      feedbacks: null,
      jd: null,
      sheet: null,
    });
  });
  it("builds folder/doc/sheet links from stored IDs", () => {
    const links = jobDriveLinks(job({ ...LINKED, jdDocId: "doc-1", trackerSheetId: "sheet-1" }));
    expect(links.folder).toEqual({ id: "folder-1", webViewLink: "https://drive.google.com/drive/folders/folder-1" });
    expect(links.resumes?.webViewLink).toBe("https://drive.google.com/drive/folders/res-1");
    expect(links.jd).toEqual({ id: "doc-1", webViewLink: "https://docs.google.com/document/d/doc-1/edit" });
    expect(links.sheet).toEqual({ id: "sheet-1", webViewLink: "https://docs.google.com/spreadsheets/d/sheet-1/edit" });
  });
});

describe("lastSyncSummaryFromReport", () => {
  it("returns null for null, empty, malformed or non-object JSON", () => {
    expect(lastSyncSummaryFromReport(null)).toBeNull();
    expect(lastSyncSummaryFromReport("")).toBeNull();
    expect(lastSyncSummaryFromReport("{not json")).toBeNull();
    expect(lastSyncSummaryFromReport("[1,2]")).toBeNull();
  });
  it("extracts the six counters, defaulting missing ones to 0 and counting errors from the list", () => {
    const report = JSON.stringify({
      pulledCreated: 2,
      pulledUpdated: 3,
      pushed: 4,
      conflicts: 1,
      archived: 0,
      errors: [{ phase: "push", message: "x" }, { phase: "pull", message: "y" }],
    });
    expect(lastSyncSummaryFromReport(report)).toEqual({
      pulledCreated: 2,
      pulledUpdated: 3,
      pushed: 4,
      conflicts: 1,
      archived: 0,
      errors: 2,
    });
    expect(lastSyncSummaryFromReport("{}")).toEqual({
      pulledCreated: 0,
      pulledUpdated: 0,
      pushed: 0,
      conflicts: 0,
      archived: 0,
      errors: 0,
    });
  });
});
