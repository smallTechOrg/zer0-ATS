import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { EmailActionError, sendActionEmail } from "@/lib/email/actions";
import { EMAIL_ACTIONS } from "@/types/prisma-json";

const SendEmailSchema = z.object({
  applicationId: z.string().min(1),
  type: z.enum(EMAIL_ACTIONS),
  force: z.boolean().optional().default(false),
});

/**
 * POST /api/email/send — alias of POST /api/applications/[id]/emails, kept so
 * the Phase 2 email-log "+ Send Email" client keeps working.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = SendEmailSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const { applicationId, type, force } = parsed.data;

  try {
    const result = await sendActionEmail(applicationId, type, { force });
    return ok(result);
  } catch (e) {
    if (e instanceof EmailActionError) {
      return err(e.code, e.message, e.status, e.details);
    }
    const message = e instanceof Error ? e.message : String(e);
    logger.error(
      { operation: "email.action", applicationId, errorMessage: message },
      "Unexpected error sending action email"
    );
    return err("INTERNAL_ERROR", message, 500);
  }
}
