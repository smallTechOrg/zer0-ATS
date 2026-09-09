import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { fullName } from "@/lib/names";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const DEFAULT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const QuerySchema = z.object({
  since: z.string().datetime({ offset: true }).optional(),
  applicationId: z.string().min(1).optional(),
  includeReapplied: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
});

/** GET /api/jobs/[id]/sync-conflicts?since=&applicationId=&includeReapplied= — newest first. */
export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }
  const { id } = await ctx.params;
  const sp = req.nextUrl.searchParams;
  const raw: Record<string, string> = {};
  for (const key of ["since", "applicationId", "includeReapplied"] as const) {
    const v = sp.get(key);
    if (v !== null && v !== "") raw[key] = v;
  }
  const parsed = QuerySchema.safeParse(raw);
  if (!parsed.success) return err("VALIDATION_ERROR", "Invalid query parameters", 422, parsed.error.issues);

  const job = await prisma.job.findUnique({ where: { id }, select: { id: true } });
  if (!job) return err("NOT_FOUND", `Job ${id} not found`, 404);

  const since = parsed.data.since ? new Date(parsed.data.since) : new Date(Date.now() - DEFAULT_WINDOW_MS);
  const where: Prisma.SyncConflictWhereInput = {
    syncRun: { jobId: id },
    resolvedAt: { gte: since },
    ...(parsed.data.applicationId ? { applicationId: parsed.data.applicationId } : {}),
    ...(parsed.data.includeReapplied ? {} : { reappliedAt: null }),
  };
  const rows = await prisma.syncConflict.findMany({
    where,
    orderBy: { resolvedAt: "desc" },
    include: { candidate: { select: { firstName: true, lastName: true, email: true } } },
  });
  const items = rows.map(({ candidate, ...c }) => ({
    ...c,
    candidateName: candidate ? fullName(candidate.firstName, candidate.lastName) : "",
    email: candidate?.email ?? "",
  }));
  return ok({ items });
}
