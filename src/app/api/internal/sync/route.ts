import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { syncAll, syncErrorResponse } from "@/lib/google/sync";

const BodySchema = z
  .object({
    jobIds: z.array(z.string().min(1)).min(1).optional(),
    dryRun: z.boolean().optional(),
    aiEnabled: z.boolean().default(false),
  })
  .strict();

/** POST /api/internal/sync — scheduler entry point; X-Internal-Secret required (spec/api.md). */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const secret = req.headers.get("x-internal-secret");
  if (!secret || secret !== process.env.INTERNAL_SECRET) {
    return err("FORBIDDEN", "Invalid internal secret", 403);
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
      dryRun: parsed.data.dryRun ?? false,
      jobIds: parsed.data.jobIds,
      trigger: "SCHEDULED",
      aiEnabled: parsed.data.aiEnabled,
    });
    return ok(result);
  } catch (e) {
    const mapped = syncErrorResponse(e);
    if (mapped) return mapped;
    const message = e instanceof Error ? e.message : String(e);
    logger.error({ operation: "sync.all", trigger: "SCHEDULED", errorMessage: message }, "Scheduled sync failed");
    return err("INTERNAL_ERROR", message, 500);
  }
}
