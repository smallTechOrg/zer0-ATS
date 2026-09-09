import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { extractFileId } from "@/lib/google/drive";
import { googleErrorResponse } from "@/lib/google/errors";
import { linkJobFolder, LinkValidationError } from "@/lib/google/link-job-folder";

const BodySchema = z.object({
  driveFolderId: z.string().min(1).optional(),
  createMissing: z.boolean().optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

async function readBody(req: NextRequest): Promise<unknown | undefined> {
  const text = await req.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }
  const { id } = await ctx.params;

  const body = await readBody(req);
  if (body === undefined) return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);

  const job = await prisma.job.findUnique({ where: { id }, select: { id: true, driveFolderId: true } });
  if (!job) return err("NOT_FOUND", `Job ${id} not found`, 404);

  let folderId: string | null = job.driveFolderId;
  if (parsed.data.driveFolderId !== undefined) {
    folderId = extractFileId(parsed.data.driveFolderId);
    if (!folderId) return err("VALIDATION_ERROR", "driveFolderId is not a Drive folder ID or URL", 422);
  }
  if (!folderId) {
    return err("VALIDATION_ERROR", "driveFolderId is required (job is not linked to a Drive folder yet)", 422);
  }

  try {
    const result = await linkJobFolder(id, folderId, { createMissing: parsed.data.createMissing ?? true });
    return ok(result);
  } catch (e) {
    if (e instanceof LinkValidationError) return err("VALIDATION_ERROR", e.message, 422);
    const g = googleErrorResponse(e);
    if (g) return g;
    logger.error({ operation: "job.linkDrive", jobId: id, errorMessage: e instanceof Error ? e.message : String(e) }, "Link failed");
    return err("INTERNAL_ERROR", "Failed to link Drive folder", 500);
  }
}
