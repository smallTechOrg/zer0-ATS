import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const UpdateFormSchema = z.object({
  title: z.string().min(1).optional(),
  description: z.string().optional(),
  isActive: z.boolean().optional(),
});

export async function PUT(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;
  const start = Date.now();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = UpdateFormSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const existing = await prisma.screeningForm.findUnique({ where: { id } });
  if (!existing) {
    return err("NOT_FOUND", `Screening form ${id} not found`, 404);
  }

  const form = await prisma.screeningForm.update({
    where: { id },
    data: parsed.data,
  });

  logger.info({ operation: "form.update", formId: id, durationMs: Date.now() - start }, "Screening form updated");
  return ok(form);
}

export async function DELETE(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;
  const start = Date.now();

  const existing = await prisma.screeningForm.findUnique({ where: { id } });
  if (!existing) {
    return err("NOT_FOUND", `Screening form ${id} not found`, 404);
  }

  const responseCount = await prisma.formResponse.count({ where: { formId: id } });
  if (responseCount > 0) {
    return err("CONFLICT", "Cannot delete form with existing submissions", 409);
  }

  await prisma.screeningForm.delete({ where: { id } });

  logger.info({ operation: "form.delete", formId: id, durationMs: Date.now() - start }, "Screening form deleted");
  return new NextResponse(null, { status: 204 });
}
