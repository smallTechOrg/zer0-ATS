/**
 * Create the "<First Last>" live-assignment doc in Candidate Submissions/
 * (spec/data.md → Lifecycle: Feedback mirroring and submission doc).
 */
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { DriveFolderNotLinkedError } from "@/lib/files/storage";
import { isConnected, GoogleNotConnectedError } from "@/lib/google/auth";
import { createDoc } from "@/lib/google/docs";
import { MIME_DOC, findChildByName, webViewLinkFor } from "@/lib/google/drive";
import { renderSubmissionDocText, submissionDocTitle } from "@/lib/google/render-docs";
import type { FormAnswer } from "@/types/prisma-json";

export { DriveFolderNotLinkedError };

export class ApplicationNotFoundError extends Error {
  constructor(id: string) {
    super(`Application ${id} not found`);
    this.name = "ApplicationNotFoundError";
  }
}

/** A submission doc already exists (stored id or same-titled doc in the folder). */
export class SubmissionDocExistsError extends Error {
  readonly docId: string;
  readonly webViewLink: string;
  constructor(docId: string, webViewLink: string) {
    super("A submission doc already exists for this candidate");
    this.name = "SubmissionDocExistsError";
    this.docId = docId;
    this.webViewLink = webViewLink;
  }
}

function parseAnswers(raw: string | null | undefined): FormAnswer[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (a): a is FormAnswer =>
        typeof a === "object" && a !== null && typeof (a as FormAnswer).question === "string" && typeof (a as FormAnswer).answer === "string"
    );
  } catch {
    return [];
  }
}

export async function createSubmissionDoc(applicationId: string): Promise<{ docId: string; webViewLink: string }> {
  const log = logger.child({ operation: "drive.createSubmissionDoc", applicationId });

  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    select: {
      id: true,
      submissionDocId: true,
      candidate: { select: { firstName: true, lastName: true } },
      job: { select: { title: true, assignmentText: true, submissionsFolderId: true } },
      formResponse: { select: { answers: true } },
    },
  });
  if (!application) throw new ApplicationNotFoundError(applicationId);

  const folderId = application.job.submissionsFolderId;
  if (!folderId) {
    throw new DriveFolderNotLinkedError("Job has no linked Candidate Submissions folder — link the job folder first");
  }
  if (!(await isConnected())) throw new GoogleNotConnectedError();

  if (application.submissionDocId) {
    throw new SubmissionDocExistsError(application.submissionDocId, webViewLinkFor(application.submissionDocId, "doc"));
  }

  const title = submissionDocTitle(application.candidate.firstName, application.candidate.lastName);
  const existing = await findChildByName(folderId, title, MIME_DOC);
  if (existing) {
    throw new SubmissionDocExistsError(existing.id, existing.webViewLink ?? webViewLinkFor(existing.id, "doc"));
  }

  const body = renderSubmissionDocText({
    firstName: application.candidate.firstName,
    lastName: application.candidate.lastName,
    jobTitle: application.job.title,
    assignmentText: application.job.assignmentText,
    answers: parseAnswers(application.formResponse?.answers),
  });

  const created = await createDoc(folderId, title, body);
  await prisma.application.update({ where: { id: applicationId }, data: { submissionDocId: created.id } });
  log.info({ docId: created.id }, "Submission doc created");
  return { docId: created.id, webViewLink: created.webViewLink };
}
