import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { syncAll, syncErrorResponse } from "@/lib/google/sync";

const BodySchema = z
  .object({
    dryRun: z.boolean().default(false),
    jobIds: z.array(z.string().min(1)).min(1).optional(),
    aiEnabled: z.boolean().default(false),
  })
  .strict();

/** POST /api/sync — sync every OPEN, sync-ready job sequentially (spec/api.md). */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }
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

  try {
    const result = await syncAll({
      dryRun: parsed.data.dryRun,
      jobIds: parsed.data.jobIds,
      trigger: "MANUAL",
      aiEnabled: parsed.data.aiEnabled,
    });
    return ok(result);
  } catch (e) {
    const mapped = syncErrorResponse(e);
    if (mapped) return mapped;
    const message = e instanceof Error ? e.message : String(e);
    logger.error({ operation: "sync.all", errorMessage: message }, "Sync-all route failed");
    return err("INTERNAL_ERROR", message, 500);
  }
}
