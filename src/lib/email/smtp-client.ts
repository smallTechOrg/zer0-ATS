import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { prisma } from "@/lib/prisma";
import { logger } from "@/lib/logger";

/**
 * Returns a configured Nodemailer transporter, or null if SMTP is not
 * configured in OrgSettings. Does not throw — callers handle null.
 */
export async function createSmtpTransporter(): Promise<Transporter | null> {
  const settings = await prisma.orgSettings.findUnique({
    where: { id: "singleton" },
  });

  const host = settings?.smtpHost;
  const user = settings?.smtpUser;
  const pass = settings?.smtpPass;

  if (!host || !user || !pass) {
    logger.warn(
      { operation: "email.smtp" },
      "SMTP not configured"
    );
    return null;
  }

  const port = settings?.smtpPort ?? 587;

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });

  return transporter;
}
