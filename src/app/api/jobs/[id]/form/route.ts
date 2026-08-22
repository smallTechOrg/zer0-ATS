import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;
  const start = Date.now();

  const form = await prisma.screeningForm.findUnique({
    where: { jobId: id },
    include: { questions: { orderBy: { order: "asc" } } },
  });

  if (!form) {
    return err("NOT_FOUND", `No screening form found for job ${id}`, 404);
  }

  logger.info({ operation: "form.getByJob", jobId: id, durationMs: Date.now() - start }, "Form fetched");
  return ok(form);
}

const CreateFormSchema = z.object({
  title: z.string().min(1).optional(),
  description: z.string().optional(),
});

export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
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

  const parsed = CreateFormSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const job = await prisma.job.findUnique({ where: { id } });
  if (!job) {
    return err("NOT_FOUND", `Job ${id} not found`, 404);
  }

  const existing = await prisma.screeningForm.findUnique({
    where: { jobId: id },
    include: { questions: { orderBy: { order: "asc" } } },
  });
  if (existing) {
    return err("CONFLICT", "A screening form already exists for this job", 409, existing);
  }

  const form = await prisma.screeningForm.create({
    data: {
      jobId: id,
      title: parsed.data.title ?? "Screening Questions",
      description: parsed.data.description ?? null,
    },
    include: { questions: { orderBy: { order: "asc" } } },
  });

  logger.info({ operation: "form.create", jobId: id, formId: form.id, durationMs: Date.now() - start }, "Screening form created");
  return ok(form, 201);
}
