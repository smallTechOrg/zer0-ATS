import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok } from "@/lib/api-response";
import { logger } from "@/lib/logger";

const DEFAULT_TEMPLATES = [
  {
    type: "APPLICATION_RECEIVED" as const,
    name: "Application Received",
    subject: "We received your application for {{role_title}}",
    body: `<p>Hi {{candidate_name}},</p>\n\n<p>Thank you for applying for the <strong>{{role_title}}</strong> position. We have received your application and will be in touch soon.</p>\n\n<p>In the meantime, please take a moment to answer a few screening questions:</p>\n\n<p><a href="{{form_link}}">Complete Screening Questions</a></p>\n\n<p>Best regards,<br/>The Hiring Team</p>`,
  },
  {
    type: "SHORTLIST" as const,
    name: "Shortlist Notification",
    subject: "Great news! You have been shortlisted for {{role_title}}",
    body: `<p>Hi {{candidate_name}},</p>\n\n<p>We are pleased to inform you that you have been shortlisted for the <strong>{{role_title}}</strong> position.</p>\n\n<p>Please schedule your interview:</p>\n\n<p><a href="{{calendly_link}}">Schedule Your Interview</a></p>\n\n<p>Best regards,<br/>The Hiring Team</p>`,
  },
];

export async function GET(_req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  let templates = await prisma.emailTemplate.findMany({
    orderBy: { createdAt: "asc" },
  });

  if (templates.length === 0) {
    logger.info(
      { operation: "email-templates.seed" },
      "No email templates found — seeding defaults"
    );

    await prisma.emailTemplate.createMany({
      data: DEFAULT_TEMPLATES,
    });

    templates = await prisma.emailTemplate.findMany({
      orderBy: { createdAt: "asc" },
    });
  }

  return ok(templates);
}
