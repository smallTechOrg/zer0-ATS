import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";

const UpdateApplicationSchema = z.object({
  manualScore: z.number().int().min(1).max(10).optional().nullable(),
  manualNotes: z.string().optional().nullable(),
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

  const application = await prisma.application.findUnique({
    where: { id },
    include: {
      candidate: { include: { profile: true } },
      job: { include: { scoringCriteria: true } },
      score: true,
      stageHistory: { orderBy: { changedAt: "asc" } },
      emailLogs: { orderBy: { sentAt: "desc" } },
      formResponses: true,
    },
  });

  if (!application) {
    return err("NOT_FOUND", `Application ${id} not found`, 404);
  }

  return ok(application);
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

  const parsed = UpdateApplicationSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const existing = await prisma.application.findUnique({ where: { id } });
  if (!existing) {
    return err("NOT_FOUND", `Application ${id} not found`, 404);
  }

  const application = await prisma.application.update({
    where: { id },
    data: {
      manualScore: parsed.data.manualScore,
      manualNotes: parsed.data.manualNotes,
    },
    include: { score: true, stageHistory: true },
  });

  return ok(application);
}
