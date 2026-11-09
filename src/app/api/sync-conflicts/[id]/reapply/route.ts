import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { cellToPatch, FIELD_SPECS, type FieldSpec } from "@/lib/google/sync/columns";
import { applyPatches } from "@/lib/google/sync/pull";
import { APP_INCLUDE, type AppRecord } from "@/lib/google/sync/context";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Locate the FieldSpec of a conflict by entity/field, disambiguated by the sheet column header. */
function findSpec(entity: string, field: string, sheetColumn: string): FieldSpec | null {
  const candidates = FIELD_SPECS.filter((s) => s.entity === entity && s.field === field && s.direction === "both");
  if (candidates.length === 0) return null;
  const byHeader = candidates.find((s) => s.header.toLowerCase() === sheetColumn.trim().toLowerCase());
  return byHeader ?? candidates[0] ?? null;
}

/** POST /api/sync-conflicts/[id]/reapply — write the preserved ATS value back (spec/api.md). */
export async function POST(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }
  const { id } = await ctx.params;
  const conflict = await prisma.syncConflict.findUnique({ where: { id } });
  if (!conflict) return err("NOT_FOUND", `Conflict ${id} not found`, 404);
  if (conflict.reappliedAt) return err("CONFLICT", "This conflict has already been re-applied", 409);
  if (!conflict.applicationId) return err("NOT_FOUND", "The conflict's application no longer exists", 404);

  const app = (await prisma.application.findUnique({ where: { id: conflict.applicationId }, include: APP_INCLUDE })) as AppRecord | null;
  if (!app || app.archivedAt !== null) return err("NOT_FOUND", "The conflict's application is archived or deleted", 404);

  const spec = findSpec(conflict.entity, conflict.field, conflict.sheetColumn);
  if (!spec) return err("VALIDATION_ERROR", `No sheet mapping for ${conflict.entity}.${conflict.field}`, 422);
  const settings = await prisma.orgSettings.findUnique({ where: { id: "singleton" }, select: { timezone: true } });
  const patch = cellToPatch(spec, conflict.atsValue ?? "", { timezone: settings?.timezone ?? "Asia/Kolkata" });
  if (!patch) return err("VALIDATION_ERROR", `Field ${conflict.field} cannot be re-applied`, 422);
  if (patch.error) return err("VALIDATION_ERROR", patch.error, 422);

  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    const result = await applyPatches(tx, app, [patch], { clock: now, note: "Re-applied ATS value after sync conflict" });
    if (result.errors.length > 0) throw new Error(result.errors.join("; "));
    return tx.syncConflict.update({ where: { id }, data: { reappliedAt: now } });
  });
  logger.info({ operation: "sync.conflict.reapply", conflictId: id, applicationId: app.id, field: conflict.field }, "ATS value re-applied");
  return ok({ conflict: updated, willPushAtNextSync: true });
}
