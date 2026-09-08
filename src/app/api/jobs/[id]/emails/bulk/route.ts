import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { EmailActionError, sendBulkActionEmails } from "@/lib/email/actions";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const BodySchema = z.object({
  type: z.enum(["SCREENING", "FORM_REMINDER"]),
  applicationIds: z.array(z.string().min(1)).optional(),
});

/** POST /api/jobs/[id]/emails/bulk — sequential SCREENING / FORM_REMINDER sends. */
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
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  try {
    const result = await sendBulkActionEmails(id, parsed.data.type, parsed.data.applicationIds);
    return ok(result);
  } catch (e) {
    if (e instanceof EmailActionError) {
      return err(e.code, e.message, e.status, e.details);
    }
    const message = e instanceof Error ? e.message : String(e);
    logger.error(
      { operation: "email.action", jobId: id, errorMessage: message },
      "Unexpected error in bulk email send"
    );
    return err("INTERNAL_ERROR", message, 500);
  }
}
