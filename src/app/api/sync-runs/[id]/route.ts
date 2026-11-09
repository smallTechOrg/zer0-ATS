import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import type { SyncReport } from "@/types/prisma-json";

interface RouteContext {
  params: Promise<{ id: string }>;
}

function parseReport(raw: string): SyncReport | null {
  try {
    const v: unknown = JSON.parse(raw);
    return typeof v === "object" && v !== null && "jobId" in v ? (v as SyncReport) : null;
  } catch {
    return null;
  }
}

/** GET /api/sync-runs/[id] — one run with its parsed report, job and conflicts. */
export async function GET(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }
  const { id } = await ctx.params;
  const run = await prisma.syncRun.findUnique({
    where: { id },
    include: { job: { select: { id: true, title: true } }, conflicts: { orderBy: { resolvedAt: "desc" } } },
  });
  if (!run) return err("NOT_FOUND", `Sync run ${id} not found`, 404);
  const { job, conflicts, ...rest } = run;
  return ok({ run: { ...rest, report: parseReport(run.report) }, job, conflicts });
}
