import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { REQUIRED_VARIABLES, TEMPLATE_VARIABLES } from "@/lib/email/default-templates";
import type { EmailType } from "@/types/prisma-json";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const UpdateEmailTemplateSchema = z.object({
  name: z.string().min(1).optional(),
  subject: z.string().min(1).optional(),
  body: z.string().min(1).optional(),
});

function withVariables<T extends { type: string }>(row: T) {
  const required = REQUIRED_VARIABLES[row.type as EmailType] ?? [];
  return {
    ...row,
    variables: TEMPLATE_VARIABLES.map((name) => ({ name, required: required.includes(name) })),
  };
}

/** Required placeholders for the type that do not appear in `subject + body`. */
function missingRequiredVariables(type: string, subject: string, body: string): string[] {
  const required = REQUIRED_VARIABLES[type as EmailType] ?? [];
  const text = `${subject}\n${body}`;
  return required.filter((v) => !text.includes(`{{${v}}}`));
}

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  const template = await prisma.emailTemplate.findUnique({ where: { id } });

  if (!template) {
    return err("NOT_FOUND", `Email template ${id} not found`, 404);
  }

  return ok(withVariables(template));
}

export async function PUT(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = UpdateEmailTemplateSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const existing = await prisma.emailTemplate.findUnique({ where: { id } });
  if (!existing) {
    return err("NOT_FOUND", `Email template ${id} not found`, 404);
  }

  const nextSubject = parsed.data.subject ?? existing.subject;
  const nextBody = parsed.data.body ?? existing.body;
  const missing = missingRequiredVariables(existing.type, nextSubject, nextBody);
  if (missing.length > 0) {
    return err(
      "VALIDATION_ERROR",
      `Template ${existing.type} must include ${missing.map((v) => `{{${v}}}`).join(", ")}`,
      422,
      { missingVariables: missing }
    );
  }

  const updated = await prisma.emailTemplate.update({
    where: { id },
    data: parsed.data,
  });

  logger.info(
    { operation: "email-template.update", templateId: id, type: updated.type },
    "Email template updated"
  );

  return ok(withVariables(updated));
}
