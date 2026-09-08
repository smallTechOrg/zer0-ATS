import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { createSmtpTransporter } from "@/lib/email/smtp-client";
import { renderEmailTemplate } from "@/lib/email/render-template";
import { TEMPLATE_VARIABLES } from "@/lib/email/default-templates";
import type { EmailType } from "@/types/prisma-json";

export const DEFAULT_ORG_NAME = "smallTech";
export const DEFAULT_TIMEZONE = "Asia/Kolkata";

/**
 * Format an interview date as `EEE, d MMM yyyy 'at' h:mm a zzz` in the given
 * IANA timezone, e.g. "Tue, 15 Sep 2026 at 2:30 pm GMT+5:30". Built from
 * Intl.DateTimeFormat parts so no date library is needed.
 */
export function formatInterviewDateTime(date: Date, timeZone: string): string {
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    });
  } catch {
    // Invalid/unknown timezone in settings → fall back to the default.
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: DEFAULT_TIMEZONE,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    });
  }

  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== "literal") parts[p.type] = p.value;
  }

  const weekday = parts.weekday ?? "";
  const day = parts.day ?? "";
  const month = parts.month ?? "";
  const year = parts.year ?? "";
  const hour = parts.hour ?? "";
  const minute = parts.minute ?? "";
  const period = (parts.dayPeriod ?? "").toLowerCase();
  const tz = parts.timeZoneName ?? "";

  return `${weekday}, ${day} ${month} ${year} at ${hour}:${minute} ${period} ${tz}`.trim();
}

export interface EmailVariables {
  vars: Record<string, string>;
  /** Variables (of the seven) that resolved to an empty string. */
  missing: string[];
}

/**
 * Build the seven template variables for an application.
 *   form_link          = job.screeningFormUrl ?? ""
 *   calendly_link      = job.calendlyUrl ?? settings.calendlyUrl ?? ""
 *   interview_datetime = formatted in settings.timezone, "" when interviewAt is null
 * Throws only when the application does not exist.
 */
export async function buildEmailVariables(applicationId: string): Promise<EmailVariables> {
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { candidate: true, job: true },
  });
  if (!application) {
    throw new Error(`Application ${applicationId} not found`);
  }

  const settings = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
  const timezone = settings?.timezone || DEFAULT_TIMEZONE;

  const firstName = application.candidate.firstName.trim();
  const lastName = application.candidate.lastName.trim();

  const vars: Record<string, string> = {
    candidate_name: `${firstName} ${lastName}`.trim(),
    first_name: firstName,
    role_title: application.job.title,
    org_name: settings?.name?.trim() || DEFAULT_ORG_NAME,
    form_link: application.job.screeningFormUrl ?? "",
    calendly_link: application.job.calendlyUrl ?? settings?.calendlyUrl ?? "",
    interview_datetime: application.interviewAt
      ? formatInterviewDateTime(application.interviewAt, timezone)
      : "",
  };

  const missing = TEMPLATE_VARIABLES.filter((k) => vars[k] === "");
  return { vars, missing };
}

export interface SendEmailResult {
  emailLogId: string;
  status: "SENT" | "FAILED";
  subject: string;
  errorMessage?: string;
}

/**
 * Render + send one email for an application and record exactly one EmailLog
 * row (SENT or FAILED). Never throws — every failure path (unknown
 * application, missing template, SMTP not configured, SMTP error) produces a
 * FAILED log with a reason. If the application itself does not exist no log
 * can be written; the returned emailLogId is "" in that case.
 */
export async function sendEmail(applicationId: string, type: EmailType): Promise<SendEmailResult> {
  const started = Date.now();

  const fail = async (subject: string, errorMessage: string): Promise<SendEmailResult> => {
    logger.warn(
      {
        operation: "email.send",
        applicationId,
        type,
        durationMs: Date.now() - started,
        errorMessage,
      },
      "Email not sent"
    );
    const log = await prisma.emailLog.create({
      data: { applicationId, type, subject, status: "FAILED", errorMessage },
    });
    return { emailLogId: log.id, status: "FAILED", subject, errorMessage };
  };

  // 1. Application (with candidate + job)
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { candidate: true, job: true },
  });
  if (!application) {
    logger.error({ operation: "email.send", applicationId, type }, "Application not found");
    return { emailLogId: "", status: "FAILED", subject: "", errorMessage: "Application not found" };
  }

  // 2. Template
  const template = await prisma.emailTemplate.findUnique({ where: { type } });
  if (!template) {
    return fail("", `Template not found for type ${type}`);
  }

  // 3. Variables + render
  let rendered: { subject: string; body: string };
  try {
    const { vars } = await buildEmailVariables(applicationId);
    rendered = renderEmailTemplate({ subject: template.subject, body: template.body }, vars);
  } catch (e) {
    return fail(template.subject, e instanceof Error ? e.message : String(e));
  }

  // 4. Transport
  const transporter = await createSmtpTransporter();
  if (!transporter) {
    return fail(rendered.subject, "SMTP not configured");
  }

  const settings = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
  const fromName = settings?.smtpFromName || settings?.name || DEFAULT_ORG_NAME;
  const fromEmail = settings?.smtpFromEmail || settings?.smtpUser || "";
  const from = `"${fromName}" <${fromEmail}>`;

  // 5. Send
  try {
    await transporter.sendMail({
      from,
      to: application.candidate.email,
      subject: rendered.subject,
      html: rendered.body,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return fail(rendered.subject, errorMessage);
  }

  const log = await prisma.emailLog.create({
    data: { applicationId, type, subject: rendered.subject, status: "SENT" },
  });

  logger.info(
    { operation: "email.send", applicationId, type, durationMs: Date.now() - started },
    "Email sent"
  );

  return { emailLogId: log.id, status: "SENT", subject: rendered.subject };
}
