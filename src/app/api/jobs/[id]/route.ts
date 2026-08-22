import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

const UpdateJobSchema = z.object({
  title: z.string().min(1).optional(),
  description: z.string().optional(),
  status: z.enum(["OPEN", "CLOSED", "ARCHIVED"]).optional(),
});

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

  const job = await prisma.job.findUnique({
    where: { id },
    include: {
      scoringCriteria: true,
      screeningForm: {
        include: { questions: { orderBy: { order: "asc" } } },
      },
      _count: { select: { applications: true } },
    },
  });

  if (!job) {
    return err("NOT_FOUND", `Job ${id} not found`, 404);
  }

  return ok(job);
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

  const parsed = UpdateJobSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const existing = await prisma.job.findUnique({ where: { id } });
  if (!existing) {
    return err("NOT_FOUND", `Job ${id} not found`, 404);
  }

  const job = await prisma.job.update({
    where: { id },
    data: parsed.data,
    include: { scoringCriteria: true },
  });

  logger.info({ operation: "job.update", jobId: id }, "Job updated");
  return ok(job);
}

export async function DELETE(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  const existing = await prisma.job.findUnique({ where: { id } });
  if (!existing) {
    return err("NOT_FOUND", `Job ${id} not found`, 404);
  }

  const job = await prisma.job.update({
    where: { id },
    data: { status: "ARCHIVED" },
  });

  logger.info({ operation: "job.archive", jobId: id }, "Job archived");
  return ok(job);
}
