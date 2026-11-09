-- Phase 5: Drive sync (hand-edited after `prisma migrate dev --create-only`).
-- Additive Google/sync columns + SyncRun/SyncSnapshot/SyncConflict tables;
-- ImportRun is replaced by SyncRun; Job.responsesSheetId/lastFormSyncAt are
-- renamed (table rebuild on SQLite, data preserved).
/*
  Warnings:

  - You are about to drop the `ImportRun` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the column `lastFormSyncAt` on the `Job` table. All the data in the column will be lost.
  - You are about to drop the column `responsesSheetId` on the `Job` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "Application" ADD COLUMN "archivedAt" DATETIME;
ALTER TABLE "Application" ADD COLUMN "archivedReason" TEXT;
ALTER TABLE "Application" ADD COLUMN "feedbackDocParsedModifiedTime" DATETIME;

-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "ImportRun";
PRAGMA foreign_keys=on;

-- CreateTable
CREATE TABLE "SyncRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "jobId" TEXT NOT NULL,
    "dryRun" BOOLEAN NOT NULL DEFAULT false,
    "trigger" TEXT NOT NULL DEFAULT 'MANUAL',
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "report" TEXT NOT NULL DEFAULT '{}',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    CONSTRAINT "SyncRun_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SyncSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "applicationId" TEXT NOT NULL,
    "masterRowIndex" INTEGER,
    "statusRowIndex" INTEGER,
    "responsesRowIndex" INTEGER,
    "masterRowHash" TEXT,
    "statusRowHash" TEXT,
    "values" TEXT NOT NULL DEFAULT '{}',
    "syncedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "syncRunId" TEXT,
    CONSTRAINT "SyncSnapshot_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SyncConflict" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "syncRunId" TEXT NOT NULL,
    "applicationId" TEXT,
    "candidateId" TEXT,
    "entity" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "sheetColumn" TEXT NOT NULL,
    "atsValue" TEXT,
    "sheetValue" TEXT,
    "resolution" TEXT NOT NULL DEFAULT 'SHEET_WINS',
    "resolvedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reappliedAt" DATETIME,
    CONSTRAINT "SyncConflict_syncRunId_fkey" FOREIGN KEY ("syncRunId") REFERENCES "SyncRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SyncConflict_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SyncConflict_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Job" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "screeningFormUrl" TEXT,
    "calendlyUrl" TEXT,
    "assignmentText" TEXT,
    "driveFolderId" TEXT,
    "resumesFolderId" TEXT,
    "submissionsFolderId" TEXT,
    "feedbacksFolderId" TEXT,
    "jdDocId" TEXT,
    "trackerSheetId" TEXT,
    "masterTabName" TEXT,
    "statusTabName" TEXT,
    "responsesTabName" TEXT,
    "lastSyncAt" DATETIME,
    "lastSyncRunId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
-- Hand-edited: carry the renamed columns across (responsesSheetId → trackerSheetId,
-- lastFormSyncAt → lastSyncAt). On Postgres the equivalent is
-- ALTER TABLE "Job" RENAME COLUMN "responsesSheetId" TO "trackerSheetId".
INSERT INTO "new_Job" ("assignmentText", "calendlyUrl", "createdAt", "description", "driveFolderId", "feedbacksFolderId", "id", "jdDocId", "responsesTabName", "resumesFolderId", "screeningFormUrl", "status", "submissionsFolderId", "title", "updatedAt", "trackerSheetId", "lastSyncAt") SELECT "assignmentText", "calendlyUrl", "createdAt", "description", "driveFolderId", "feedbacksFolderId", "id", "jdDocId", "responsesTabName", "resumesFolderId", "screeningFormUrl", "status", "submissionsFolderId", "title", "updatedAt", "responsesSheetId", "lastFormSyncAt" FROM "Job";
DROP TABLE "Job";
ALTER TABLE "new_Job" RENAME TO "Job";
CREATE TABLE "new_OrgSettings" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'singleton',
    "name" TEXT NOT NULL DEFAULT 'Zer0-ATS',
    "calendlyUrl" TEXT,
    "smtpHost" TEXT,
    "smtpPort" INTEGER,
    "smtpUser" TEXT,
    "smtpPass" TEXT,
    "smtpFromName" TEXT,
    "smtpFromEmail" TEXT,
    "autoSendScreeningOnCreate" BOOLEAN NOT NULL DEFAULT false,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "googleRefreshToken" TEXT,
    "googleAccessToken" TEXT,
    "googleTokenExpiresAt" DATETIME,
    "googleConnectedEmail" TEXT,
    "googleScopes" TEXT NOT NULL DEFAULT '[]',
    "googleConnectedAt" DATETIME,
    "hiringRootFolderId" TEXT,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_OrgSettings" ("autoSendScreeningOnCreate", "calendlyUrl", "hiringRootFolderId", "id", "name", "smtpFromEmail", "smtpFromName", "smtpHost", "smtpPass", "smtpPort", "smtpUser", "timezone", "updatedAt") SELECT "autoSendScreeningOnCreate", "calendlyUrl", "hiringRootFolderId", "id", "name", "smtpFromEmail", "smtpFromName", "smtpHost", "smtpPass", "smtpPort", "smtpUser", "timezone", "updatedAt" FROM "OrgSettings";
DROP TABLE "OrgSettings";
ALTER TABLE "new_OrgSettings" RENAME TO "OrgSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "SyncSnapshot_applicationId_key" ON "SyncSnapshot"("applicationId");
