import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email/send-email";

const SendEmailSchema = z.object({
  applicationId: z.string().min(1),
  type: z.enum(["APPLICATION_RECEIVED", "SHORTLIST"]),
});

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

  const { applicationId, type } = parsed.data;

  const application = await prisma.application.findUnique({
    where: { id: applicationId },
  });

  if (!application) {
    return err("NOT_FOUND", `Application ${applicationId} not found`, 404);
  }

  logger.info(
    { operation: "email.queue", applicationId, type },
    "Queuing email send"
  );

  // sendEmail never throws — EmailLog captures the real status
  await sendEmail(applicationId, type);

  return ok({ message: "Email queued" });
}
