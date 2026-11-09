import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const BodySchema = z.object({ archived: z.boolean() }).strict();

/** POST /api/applications/[id]/archive { archived } — set/clear the manual archive state. */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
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
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);

  const existing = await prisma.application.findUnique({ where: { id }, select: { id: true, archivedAt: true } });
  if (!existing) return err("NOT_FOUND", `Application ${id} not found`, 404);

  const application = await prisma.application.update({
    where: { id },
    data: parsed.data.archived ? { archivedAt: new Date(), archivedReason: "MANUAL" } : { archivedAt: null, archivedReason: null },
    include: { candidate: true, job: { select: { id: true, title: true } }, score: true },
  });
  logger.info({ operation: "application.archive", applicationId: id, archived: parsed.data.archived }, "Application archive state changed");
  return ok(application);
}
