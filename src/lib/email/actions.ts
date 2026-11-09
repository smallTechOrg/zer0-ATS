/**
 * Admin email actions (spec/api.md → POST /api/applications/[id]/emails).
 *
 * Wraps `sendEmail` with the per-action preconditions, stage-eligibility rules
 * and post-send side effects (pipeline transitions). Precondition violations
 * throw `EmailActionError`; SMTP failures resolve with `ok: false` and never
 * change the stage.
 */
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { createSmtpTransporter } from "@/lib/email/smtp-client";
import { sendEmail } from "@/lib/email/send-email";
import { applyTransition } from "@/lib/pipeline/transitions";
import type { EmailAction, EmailType, PipelineStage } from "@/types/prisma-json";

export type EmailActionErrorCode =
  | "SMTP_NOT_CONFIGURED"
  | "FORM_URL_NOT_CONFIGURED"
  | "CALENDLY_NOT_CONFIGURED"
  | "INTERVIEW_NOT_SCHEDULED"
  | "STAGE_NOT_ELIGIBLE"
  | "TERMINAL_STAGE"
  | "NOT_FOUND";

export class EmailActionError extends Error {
  code: EmailActionErrorCode;
  status: number;
  details?: unknown;

  constructor(code: EmailActionErrorCode, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = "EmailActionError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const TERMINAL_STAGES: readonly PipelineStage[] = ["HIRED", "REJECTED"];

/** Stages from which each action may be sent without `force`. */
const ELIGIBLE_STAGES: Record<EmailAction, readonly PipelineStage[]> = {
  SCREENING: ["NEW", "SCREENING_SENT"],
  SHORTLIST: ["SHORTLISTED"],
  REJECTION: [
    "NEW",
    "SCREENING_SENT",
    "FORM_FILLED",
    "ON_HOLD",
    "SHORTLISTED",
    "INTERVIEW_SCHEDULED",
    "FEEDBACK_COMPLETED",
    "REJECTED",
  ],
  FORM_REMINDER: ["SCREENING_SENT"],
  INTERVIEW_REMINDER: ["INTERVIEW_SCHEDULED"],
};

/** Actions where `force` widens eligibility to any non-terminal stage. */
const FORCEABLE_ACTIONS: readonly EmailAction[] = ["SHORTLIST", "FORM_REMINDER"];

export type EligibilityResult =
  | { ok: true }
  | { ok: false; code: "STAGE_NOT_ELIGIBLE" | "TERMINAL_STAGE"; message: string };

/**
 * Pure stage-eligibility check implementing the api.md rules table:
 *   SCREENING          NEW, SCREENING_SENT
 *   SHORTLIST          SHORTLISTED (any non-terminal with force)
 *   REJECTION          any non-terminal, or REJECTED (re-send)
 *   FORM_REMINDER      SCREENING_SENT (any non-terminal with force)
 *   INTERVIEW_REMINDER INTERVIEW_SCHEDULED
 *   HIRED              always TERMINAL_STAGE; REJECTED only accepts REJECTION.
 */
export function checkEligibility(
  action: EmailAction,
  stage: PipelineStage,
  force = false
): EligibilityResult {
  if (stage === "HIRED") {
    return { ok: false, code: "TERMINAL_STAGE", message: "Application is in a terminal stage (HIRED)" };
  }
  if (stage === "REJECTED" && action !== "REJECTION") {
    return {
      ok: false,
      code: "TERMINAL_STAGE",
      message: "Application is REJECTED; only the rejection email can be re-sent",
    };
  }
  if (ELIGIBLE_STAGES[action].includes(stage)) return { ok: true };
  if (force && FORCEABLE_ACTIONS.includes(action) && !TERMINAL_STAGES.includes(stage)) {
    return { ok: true };
  }
  return {
    ok: false,
    code: "STAGE_NOT_ELIGIBLE",
    message: `${action} email cannot be sent from stage ${stage}`,
  };
}

/** "Was ever interviewed" = interviewAt != null OR any StageHistory.toStage == INTERVIEW_SCHEDULED. */
export async function wasInterviewed(applicationId: string): Promise<boolean> {
  const app = await prisma.application.findUnique({
    where: { id: applicationId },
    select: { interviewAt: true },
  });
  if (!app) return false;
  if (app.interviewAt) return true;
  const history = await prisma.stageHistory.count({
    where: { applicationId, toStage: "INTERVIEW_SCHEDULED" },
  });
  return history > 0;
}

/** Map an admin action to the concrete template type. */
export function resolveEmailType(action: EmailAction, ctx: { wasInterviewed: boolean }): EmailType {
  switch (action) {
    case "REJECTION":
      return ctx.wasInterviewed ? "REJECTION_POST_INTERVIEW" : "REJECTION_PRE_INTERVIEW";
    case "SCREENING":
    case "SHORTLIST":
    case "FORM_REMINDER":
    case "INTERVIEW_REMINDER":
      return action;
  }
}

export interface SendActionResult {
  ok: boolean;
  emailLogId: string;
  resolvedType: EmailType;
  stage: PipelineStage;
  error?: string;
}

async function assertSmtpConfigured(): Promise<void> {
  const settings = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
  if (!settings?.smtpHost) {
    throw new EmailActionError("SMTP_NOT_CONFIGURED", "SMTP is not configured in Settings");
  }
  const transporter = await createSmtpTransporter();
  if (!transporter) {
    throw new EmailActionError("SMTP_NOT_CONFIGURED", "SMTP is not configured in Settings");
  }
}

export async function sendActionEmail(
  applicationId: string,
  action: EmailAction,
  opts: { force?: boolean } = {}
): Promise<SendActionResult> {
  const started = Date.now();
  const force = opts.force ?? false;

  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { job: true },
  });
  if (!application) {
    throw new EmailActionError("NOT_FOUND", `Application ${applicationId} not found`, 404);
  }

  await assertSmtpConfigured();

  // Per-action configuration preconditions
  if (action === "SCREENING" || action === "FORM_REMINDER") {
    if (!application.job.screeningFormUrl) {
      throw new EmailActionError(
        "FORM_URL_NOT_CONFIGURED",
        `Job "${application.job.title}" has no screening form URL configured`,
        400,
        { jobId: application.jobId }
      );
    }
  }
  if (action === "SHORTLIST") {
    const settings = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
    if (!application.job.calendlyUrl && !settings?.calendlyUrl) {
      throw new EmailActionError(
        "CALENDLY_NOT_CONFIGURED",
        "No Calendly link configured on the job or in Settings",
        400,
        { jobId: application.jobId }
      );
    }
  }
  if (action === "INTERVIEW_REMINDER" && !application.interviewAt) {
    throw new EmailActionError(
      "INTERVIEW_NOT_SCHEDULED",
      "Interview date/time is not set for this application"
    );
  }

  // Stage eligibility
  const stage = application.stage as PipelineStage;
  const eligibility = checkEligibility(action, stage, force);
  if (!eligibility.ok) {
    throw new EmailActionError(eligibility.code, eligibility.message, 400, {
      currentStage: stage,
      action,
    });
  }

  const resolvedType = resolveEmailType(action, {
    wasInterviewed: action === "REJECTION" ? await wasInterviewed(applicationId) : false,
  });

  const result = await sendEmail(applicationId, resolvedType);

  if (result.status !== "SENT") {
    logger.warn(
      {
        operation: "email.action",
        applicationId,
        action,
        resolvedType,
        stage,
        durationMs: Date.now() - started,
        errorMessage: result.errorMessage,
      },
      "Action email failed"
    );
    return {
      ok: false,
      emailLogId: result.emailLogId,
      resolvedType,
      stage,
      error: result.errorMessage ?? "Email send failed",
    };
  }

  // Side effects on SENT
  let finalStage: PipelineStage = stage;
  const now = new Date();

  if (action === "SCREENING") {
    if (stage === "NEW") {
      const updated = await applyTransition(applicationId, "SCREENING_SENT", {
        note: "Screening email sent",
      });
      finalStage = updated.stage as PipelineStage;
    }
    if (!application.screeningSentAt) {
      await prisma.application.update({
        where: { id: applicationId },
        data: { screeningSentAt: now },
      });
    }
  } else if (action === "REJECTION") {
    if (stage !== "REJECTED") {
      const updated = await applyTransition(applicationId, "REJECTED", {
        note: "Rejection email sent",
      });
      finalStage = updated.stage as PipelineStage;
    }
    // applyTransition sets these on → REJECTED; keep idempotent guarantees here too.
    const fresh = await prisma.application.findUnique({
      where: { id: applicationId },
      select: { decidedAt: true, hiringDecision: true },
    });
    if (fresh && (fresh.decidedAt === null || fresh.hiringDecision === "PENDING")) {
      await prisma.application.update({
        where: { id: applicationId },
        data: {
          decidedAt: fresh.decidedAt ?? now,
          hiringDecision: fresh.hiringDecision === "PENDING" ? "REJECT" : fresh.hiringDecision,
        },
      });
    }
  }

  logger.info(
    {
      operation: "email.action",
      applicationId,
      action,
      resolvedType,
      fromStage: stage,
      toStage: finalStage,
      emailLogId: result.emailLogId,
      durationMs: Date.now() - started,
    },
    "Action email sent"
  );

  return { ok: true, emailLogId: result.emailLogId, resolvedType, stage: finalStage };
}

// ─── Bulk ─────────────────────────────────────────────────────────────────────

export type BulkEmailType = "SCREENING" | "FORM_REMINDER";

export interface BulkSendResult {
  requested: number;
  sent: number;
  failed: { applicationId: string; candidateName: string; error: string }[];
  skipped: {
    applicationId: string;
    candidateName: string;
    reason: "STAGE_NOT_ELIGIBLE" | "NOT_IN_JOB";
  }[];
}

const BULK_DEFAULT_STAGE: Record<BulkEmailType, PipelineStage> = {
  SCREENING: "NEW",
  FORM_REMINDER: "SCREENING_SENT",
};

/**
 * Send SCREENING / FORM_REMINDER to many applications of a job, sequentially.
 * Default selection: every application of the job in the type's default stage.
 * Explicit IDs: any application of the job (SCREENING re-send to SCREENING_SENT
 * allowed); IDs not belonging to the job are skipped as NOT_IN_JOB.
 * Whole-request preconditions (job exists, SMTP, form URL) throw before iterating.
 */
export async function sendBulkActionEmails(
  jobId: string,
  type: BulkEmailType,
  applicationIds?: string[]
): Promise<BulkSendResult> {
  const started = Date.now();

  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) {
    throw new EmailActionError("NOT_FOUND", `Job ${jobId} not found`, 404);
  }

  await assertSmtpConfigured();

  if (!job.screeningFormUrl) {
    throw new EmailActionError(
      "FORM_URL_NOT_CONFIGURED",
      `Job "${job.title}" has no screening form URL configured`,
      400,
      { jobId }
    );
  }

  const result: BulkSendResult = { requested: 0, sent: 0, failed: [], skipped: [] };

  type Target = { id: string; jobId: string; candidateName: string };
  let targets: Target[];

  if (applicationIds && applicationIds.length > 0) {
    const uniqueIds = Array.from(new Set(applicationIds));
    const found = await prisma.application.findMany({
      where: { id: { in: uniqueIds } },
      include: { candidate: { select: { firstName: true, lastName: true } } },
    });
    const byId = new Map(found.map((a) => [a.id, a]));
    targets = [];
    for (const id of uniqueIds) {
      const app = byId.get(id);
      const candidateName = app
        ? `${app.candidate.firstName} ${app.candidate.lastName}`.trim()
        : "";
      if (!app || app.jobId !== jobId) {
        result.skipped.push({ applicationId: id, candidateName, reason: "NOT_IN_JOB" });
        continue;
      }
      targets.push({ id: app.id, jobId: app.jobId, candidateName });
    }
    result.requested = uniqueIds.length;
  } else {
    const found = await prisma.application.findMany({
      where: { jobId, stage: BULK_DEFAULT_STAGE[type] },
      orderBy: { appliedAt: "asc" },
      include: { candidate: { select: { firstName: true, lastName: true } } },
    });
    targets = found.map((a) => ({
      id: a.id,
      jobId: a.jobId,
      candidateName: `${a.candidate.firstName} ${a.candidate.lastName}`.trim(),
    }));
    result.requested = targets.length;
  }

  for (const t of targets) {
    try {
      const r = await sendActionEmail(t.id, type);
      if (r.ok) {
        result.sent += 1;
      } else {
        result.failed.push({
          applicationId: t.id,
          candidateName: t.candidateName,
          error: r.error ?? "Email send failed",
        });
      }
    } catch (e) {
      if (
        e instanceof EmailActionError &&
        (e.code === "STAGE_NOT_ELIGIBLE" || e.code === "TERMINAL_STAGE")
      ) {
        result.skipped.push({
          applicationId: t.id,
          candidateName: t.candidateName,
          reason: "STAGE_NOT_ELIGIBLE",
        });
      } else {
        result.failed.push({
          applicationId: t.id,
          candidateName: t.candidateName,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }

  logger.info(
    {
      operation: "email.action",
      jobId,
      type,
      requested: result.requested,
      sent: result.sent,
      failed: result.failed.length,
      skipped: result.skipped.length,
      durationMs: Date.now() - started,
    },
    "Bulk action emails processed"
  );

  return result;
}
