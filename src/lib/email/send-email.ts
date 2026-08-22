import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { createSmtpTransporter } from "@/lib/email/smtp-client";
import { renderEmailTemplate } from "@/lib/email/render-template";
import type { EmailType } from "@/types/prisma-json";

/**
 * Send an email for an application.
 * Never throws — logs and records FAILED EmailLog if something goes wrong.
 */
export async function sendEmail(
  applicationId: string,
  type: EmailType
): Promise<void> {
  // 1. Fetch the application with candidate + job
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: {
      candidate: true,
      job: true,
    },
  });

  if (!application) {
    logger.error(
      { operation: "email.send", applicationId, type },
      "Application not found"
    );
    return;
  }

  // 2. Fetch the EmailTemplate for the given type
  const template = await prisma.emailTemplate.findUnique({
    where: { type },
  });

  if (!template) {
    logger.warn(
      { operation: "email.send", applicationId, type },
      "Email template not found"
    );
    await prisma.emailLog.create({
      data: {
        applicationId,
        type,
        subject: "",
        status: "FAILED",
        errorMessage: `Email template for type ${type} not found`,
      },
    });
    return;
  }

  // 3. Fetch OrgSettings to build variables
  const settings = await prisma.orgSettings.findUnique({
    where: { id: "singleton" },
  });

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  const vars: Record<string, string> = {
    candidate_name: `${application.candidate.firstName} ${application.candidate.lastName}`,
    role_title: application.job.title,
    form_link: `${appUrl}/apply/${application.formToken}`,
    calendly_link: settings?.calendlyUrl ?? "Link coming soon",
  };

  // 4. Render subject + body
  const rendered = renderEmailTemplate(
    { subject: template.subject, body: template.body },
    vars
  );

  // 5. Create SMTP transporter
  const transporter = await createSmtpTransporter();

  if (!transporter) {
    logger.warn(
      { operation: "email.send", applicationId, type },
      "SMTP not configured — email not sent"
    );
    await prisma.emailLog.create({
      data: {
        applicationId,
        type,
        subject: rendered.subject,
        status: "FAILED",
        errorMessage: "SMTP not configured",
      },
    });
    return;
  }

  // 6. Send via transporter
  const fromName = settings?.smtpFromName ?? "Zer0-ATS";
  const fromEmail = settings?.smtpFromEmail ?? settings?.smtpUser ?? "";
  const from = `"${fromName}" <${fromEmail}>`;

  try {
    await transporter.sendMail({
      from,
      to: application.candidate.email,
      subject: rendered.subject,
      html: rendered.body,
    });

    // 7. On success: create EmailLog with status SENT
    await prisma.emailLog.create({
      data: {
        applicationId,
        type,
        subject: rendered.subject,
        status: "SENT",
      },
    });

    logger.info(
      { operation: "email.send", applicationId, type },
      "Email sent successfully"
    );
  } catch (error) {
    // 8. On error: create EmailLog with status FAILED
    const errorMessage =
      error instanceof Error ? error.message : String(error);

    logger.error(
      { operation: "email.send", applicationId, type, err: errorMessage },
      "Failed to send email"
    );

    await prisma.emailLog.create({
      data: {
        applicationId,
        type,
        subject: rendered.subject,
        status: "FAILED",
        errorMessage,
      },
    });
  }
}
