import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import type { SyncReport } from "@/types/prisma-json";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const QuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });

function parseReport(raw: string): SyncReport | null {
  try {
    const v: unknown = JSON.parse(raw);
    return typeof v === "object" && v !== null && "jobId" in v ? (v as SyncReport) : null;
  } catch {
    return null;
  }
}

function summarise(report: SyncReport | null): {
  pulledCreated: number;
  pulledUpdated: number;
  pushed: number;
  conflicts: number;
  archived: number;
  errors: number;
} {
  return {
    pulledCreated: report?.pulledCreated ?? 0,
    pulledUpdated: report?.pulledUpdated ?? 0,
    pushed: report?.pushed ?? 0,
    conflicts: report?.conflicts ?? 0,
    archived: report?.archived ?? 0,
    errors: report?.errors.length ?? 0,
  };
}

/** GET /api/jobs/[id]/sync-runs?limit=20 — newest first. */
export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }
  const { id } = await ctx.params;
  const limitRaw = req.nextUrl.searchParams.get("limit");
  const parsed = QuerySchema.safeParse(limitRaw ? { limit: Math.min(Number(limitRaw), 100) } : {});
  if (!parsed.success) return err("VALIDATION_ERROR", "Invalid query parameters", 422, parsed.error.issues);

  const job = await prisma.job.findUnique({ where: { id }, select: { id: true } });
  if (!job) return err("NOT_FOUND", `Job ${id} not found`, 404);

  const runs = await prisma.syncRun.findMany({ where: { jobId: id }, orderBy: { startedAt: "desc" }, take: parsed.data.limit });
  const items = runs.map((r) => {
    const report = parseReport(r.report);
    return {
      id: r.id,
      dryRun: r.dryRun,
      trigger: r.trigger,
      status: r.status,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      summary: summarise(report),
      report,
    };
  });
  return ok({ items });
}
