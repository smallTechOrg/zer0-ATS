import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { EmailActionError, sendActionEmail } from "@/lib/email/actions";
import { EMAIL_ACTIONS } from "@/types/prisma-json";

interface RouteContext {
  params: Promise<{ id: string }>;
}

const BodySchema = z.object({
  type: z.enum(EMAIL_ACTIONS),
  force: z.boolean().optional().default(false),
});

/** POST /api/applications/[id]/emails — send one action email. */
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
    const result = await sendActionEmail(id, parsed.data.type, { force: parsed.data.force });
    return ok(result);
  } catch (e) {
    if (e instanceof EmailActionError) {
      return err(e.code, e.message, e.status, e.details);
    }
    const message = e instanceof Error ? e.message : String(e);
    logger.error(
      { operation: "email.action", applicationId: id, errorMessage: message },
      "Unexpected error sending action email"
    );
    return err("INTERNAL_ERROR", message, 500);
  }
}
