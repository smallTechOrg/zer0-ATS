import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { syncErrorResponse, syncJob } from "@/lib/google/sync";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const BodySchema = z.object({ dryRun: z.boolean().default(false), aiEnabled: z.boolean().default(false) }).strict();

/** POST /api/jobs/[id]/sync — run a sync for one job (spec/api.md). */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }
  const { id } = await ctx.params;

  let body: unknown = {};
  const raw = await req.text();
  if (raw.trim() !== "") {
    try {
      body = JSON.parse(raw);
    } catch {
      return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
    }
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);

  const job = await prisma.job.findUnique({ where: { id }, select: { id: true } });
  if (!job) return err("NOT_FOUND", `Job ${id} not found`, 404);

  try {
    const report = await syncJob(id, { dryRun: parsed.data.dryRun, trigger: "MANUAL", aiEnabled: parsed.data.aiEnabled });
    return ok({ syncRunId: report.syncRunId, report });
  } catch (e) {
    const mapped = syncErrorResponse(e);
    if (mapped) return mapped;
    const message = e instanceof Error ? e.message : String(e);
    logger.error({ operation: "sync.job", jobId: id, errorMessage: message }, "Sync route failed");
    return err("INTERNAL_ERROR", message, 500);
  }
}
