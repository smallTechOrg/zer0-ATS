import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { renderEmailTemplate } from "@/lib/email/render-template";
import { buildEmailVariables, DEFAULT_ORG_NAME } from "@/lib/email/send-email";
import { TEMPLATE_VARIABLES } from "@/lib/email/default-templates";
import { EMAIL_TYPES } from "@/types/prisma-json";

const BodySchema = z.object({
  type: z.enum(EMAIL_TYPES),
  applicationId: z.string().min(1).optional(),
  subject: z.string().optional(),
  body: z.string().optional(),
});

/** Sample values used when no applicationId is supplied. */
async function sampleVariables(): Promise<Record<string, string>> {
  const settings = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
  return {
    candidate_name: "Priya Sharma",
    first_name: "Priya",
    role_title: "AI Engineer",
    org_name: settings?.name?.trim() || DEFAULT_ORG_NAME,
    form_link: "https://forms.gle/example",
    calendly_link: "https://calendly.com/example",
    interview_datetime: "Tue, 15 Sep 2026 at 2:30 pm IST",
  };
}

/** POST /api/email-templates/preview — render stored or unsaved template with real/sample values. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }
  const { type, applicationId } = parsed.data;

  // Template source: supplied unsaved fields override the stored row.
  let subject = parsed.data.subject;
  let body = parsed.data.body;
  if (subject === undefined || body === undefined) {
    const stored = await prisma.emailTemplate.findUnique({ where: { type } });
    if (!stored) {
      return err("NOT_FOUND", `Email template ${type} not found`, 404);
    }
    subject ??= stored.subject;
    body ??= stored.body;
  }

  // Variables: real application values or samples.
  let vars: Record<string, string>;
  let missing: string[];
  if (applicationId) {
    const exists = await prisma.application.findUnique({
      where: { id: applicationId },
      select: { id: true },
    });
    if (!exists) {
      return err("NOT_FOUND", `Application ${applicationId} not found`, 404);
    }
    ({ vars, missing } = await buildEmailVariables(applicationId));
  } else {
    vars = await sampleVariables();
    missing = [];
  }

  const rendered = renderEmailTemplate({ subject, body }, vars);
  const used = `${subject}\n${body}`;
  const missingVariables = TEMPLATE_VARIABLES.filter(
    (v) => missing.includes(v) && used.includes(`{{${v}}}`)
  );

  return ok({ subject: rendered.subject, html: rendered.body, missingVariables });
}
