import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { parseResume } from "@/lib/ai/parse-resume";
import { prisma } from "@/lib/prisma";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

const BodySchema = z.object({
  candidateId: z.string().min(1),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  // Validate internal secret
  const secret = req.headers.get("x-internal-secret");
  if (!secret || secret !== process.env.INTERNAL_SECRET) {
    return err("UNAUTHORIZED", "Invalid internal secret", 401);
  }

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

  const { candidateId } = parsed.data;

  try {
    await parseResume(candidateId);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.error({ operation: "internal.parse", candidateId, errorMessage: msg }, "Parse failed");
    return err("INTERNAL_ERROR", msg, 500);
  }

  const profile = await prisma.candidateProfile.findUnique({
    where: { candidateId },
  });

  return ok(profile);
}
