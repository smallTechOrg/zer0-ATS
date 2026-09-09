/**
 * Mirror an application's interview feedback + hiring decision into its
 * "<Name> - Feedback" Google Doc (spec/data.md → Lifecycle: Feedback mirroring).
 */
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { isGoogleConfigured } from "@/lib/config";
import { isConnected } from "@/lib/google/auth";
import { createDoc, replaceDocBody, getDocModifiedTime } from "@/lib/google/docs";
import { MIME_DOC, findChildByName, webViewLinkFor } from "@/lib/google/drive";
import { feedbackDocTitle, renderFeedbackDocText } from "@/lib/google/render-docs";
import { parseCriteriaScores } from "@/lib/pipeline/feedback-aggregate";
import { DEFAULT_TIMEZONE } from "@/lib/email/send-email";

const OPERATION = "drive.mirrorFeedbackDoc";

export interface MirrorFeedbackDocResult {
  docId: string;
  webViewLink: string;
  feedbackDocSyncedAt: Date;
}

/**
 * Write the feedback doc for `applicationId`. Returns null (with a log line)
 * when the application is missing, the job has no `feedbacksFolderId`, or
 * Google is not connected. Google/DB failures propagate to the caller.
 */
export async function mirrorFeedbackDoc(applicationId: string): Promise<MirrorFeedbackDocResult | null> {
  const log = logger.child({ operation: OPERATION, applicationId });

  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    select: {
      id: true,
      interviewAt: true,
      hiringDecision: true,
      hiringDecisionNotes: true,
      feedbackDocId: true,
      candidate: { select: { firstName: true, lastName: true } },
      job: { select: { title: true, feedbacksFolderId: true } },
      feedbacks: {
        orderBy: { submittedAt: "asc" },
        select: { interviewerName: true, rating: true, criteriaScores: true, notes: true, submittedAt: true },
      },
    },
  });
  if (!application) {
    log.warn("Application not found — feedback doc not mirrored");
    return null;
  }

  const folderId = application.job.feedbacksFolderId;
  if (!folderId) {
    log.info("Job has no feedbacksFolderId — feedback doc not mirrored");
    return null;
  }
  if (!(await isConnected())) {
    log.info("Google not connected — feedback doc not mirrored");
    return null;
  }

  const settings = await prisma.orgSettings.findUnique({ where: { id: "singleton" }, select: { timezone: true } });
  const timezone = settings?.timezone || DEFAULT_TIMEZONE;
  const now = new Date();

  const body = renderFeedbackDocText({
    firstName: application.candidate.firstName,
    lastName: application.candidate.lastName,
    jobTitle: application.job.title,
    interviewAt: application.interviewAt,
    timezone,
    feedbacks: application.feedbacks.map((f) => ({
      interviewerName: f.interviewerName,
      rating: f.rating,
      criteriaScores: parseCriteriaScores(f.criteriaScores),
      notes: f.notes,
      submittedAt: f.submittedAt,
    })),
    hiringDecision: application.hiringDecision,
    hiringDecisionNotes: application.hiringDecisionNotes,
    now,
  });

  const title = feedbackDocTitle(application.candidate.firstName, application.candidate.lastName);
  let docId: string;
  let webViewLink: string;

  if (application.feedbackDocId) {
    docId = application.feedbackDocId;
    webViewLink = webViewLinkFor(docId, "doc");
    await replaceDocBody(docId, body);
    log.info({ docId, mode: "replace" }, "Feedback doc updated");
  } else {
    const existing = await findChildByName(folderId, title, MIME_DOC);
    if (existing) {
      docId = existing.id;
      webViewLink = existing.webViewLink ?? webViewLinkFor(docId, "doc");
      await replaceDocBody(docId, body);
      log.info({ docId, mode: "adopt" }, "Existing feedback doc adopted and updated");
    } else {
      const created = await createDoc(folderId, title, body);
      docId = created.id;
      webViewLink = created.webViewLink;
      log.info({ docId, mode: "create" }, "Feedback doc created");
    }
  }

  // Record the doc's post-write modifiedTime so the next sync does not re-parse our own text.
  const feedbackDocParsedModifiedTime = await getDocModifiedTime(docId);
  await prisma.application.update({
    where: { id: applicationId },
    data: { feedbackDocId: docId, feedbackDocSyncedAt: now, feedbackDocParsedModifiedTime },
  });

  return { docId, webViewLink, feedbackDocSyncedAt: now };
}

/**
 * Fire-and-forget mirror after an ATS-side feedback/decision write. Returns
 * true when a mirror was queued (Google client configured), false otherwise.
 * Never throws; background failures are logged.
 */
export function queueFeedbackDocMirror(applicationId: string): boolean {
  if (!isGoogleConfigured()) return false;
  void mirrorFeedbackDoc(applicationId).catch((e: unknown) => {
    logger.error(
      { operation: OPERATION, applicationId, errorMessage: e instanceof Error ? e.message : String(e) },
      "Background feedback doc mirror failed"
    );
  });
  return true;
}
