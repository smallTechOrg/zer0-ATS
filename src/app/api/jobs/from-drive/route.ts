import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { exportDocText, extractFileId, getFile, MIME_FOLDER } from "@/lib/google/drive";
import { googleErrorResponse } from "@/lib/google/errors";
import { linkJobFolder, LinkValidationError } from "@/lib/google/link-job-folder";

const BodySchema = z.object({
  driveFolderId: z.string().min(1, "driveFolderId is required"),
  title: z.string().min(1).max(200).optional(),
  description: z.string().optional(),
});

const JD_DESCRIPTION_MAX = 8000;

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
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);

  const folderId = extractFileId(parsed.data.driveFolderId);
  if (!folderId) return err("VALIDATION_ERROR", "driveFolderId is not a Drive folder ID or URL", 422);

  const settings = await prisma.orgSettings.findUnique({
    where: { id: "singleton" },
    select: { hiringRootFolderId: true },
  });
  const rootId = settings?.hiringRootFolderId ?? null;
  if (!rootId) {
    return err("VALIDATION_ERROR", "Hiring root folder is not configured in Settings (hiringRootFolderId)", 422);
  }

  const existing = await prisma.job.findFirst({ where: { driveFolderId: folderId }, select: { id: true, title: true } });
  if (existing) {
    return err("CONFLICT", `Job "${existing.title}" already references this Drive folder`, 409, { jobId: existing.id });
  }

  let createdJobId: string | null = null;
  try {
    const folder = await getFile(folderId);
    if (folder.mimeType !== MIME_FOLDER) return err("VALIDATION_ERROR", `"${folder.name}" is not a folder`, 422);
    if (!(folder.parents ?? []).includes(rootId)) {
      return err("VALIDATION_ERROR", `Folder "${folder.name}" is not a child of the hiring root folder`, 422, {
        parents: folder.parents ?? [],
        hiringRootFolderId: rootId,
      });
    }

    const created = await prisma.job.create({
      data: {
        title: parsed.data.title ?? folder.name.trim().slice(0, 200),
        description: parsed.data.description,
        status: "OPEN",
        scoringCriteria: {
          create: {
            skillsWeight: 0.3,
            experienceWeight: 0.25,
            educationWeight: 0.2,
            relevanceWeight: 0.25,
            requiredSkills: "[]",
            preferredSkills: "[]",
            minEducationLevel: "NONE",
          },
        },
      },
    });

    createdJobId = created.id;

    const linked = await linkJobFolder(created.id, folderId, { createMissing: true });

    if (linked.jdDocId && parsed.data.description === undefined) {
      try {
        const text = (await exportDocText(linked.jdDocId)).trim();
        if (text) {
          await prisma.job.update({ where: { id: created.id }, data: { description: text.slice(0, JD_DESCRIPTION_MAX) } });
        }
      } catch (e) {
        // The job is created and linked; a JD export failure is a warning, not a failure.
        linked.warnings.push(`Could not read the JD doc: ${e instanceof Error ? e.message : String(e)}`);
        logger.warn({ operation: "job.fromDrive", jobId: created.id, jdDocId: linked.jdDocId }, "JD export failed");
      }
    }

    const job = await prisma.job.findUnique({ where: { id: created.id }, include: { scoringCriteria: true } });
    logger.info({ operation: "job.fromDrive", jobId: created.id, driveFolderId: folderId, syncReady: linked.syncReady }, "Job created from Drive");
    return ok({ job, linked }, 201);
  } catch (e) {
    if (createdJobId) {
      // Linking failed after the job row was created: roll back so a retry is not a CONFLICT.
      await prisma.job.delete({ where: { id: createdJobId } }).catch(() => undefined);
    }
    if (e instanceof LinkValidationError) return err("VALIDATION_ERROR", e.message, 422);
    const g = googleErrorResponse(e);
    if (g) return g;
    logger.error({ operation: "job.fromDrive", driveFolderId: folderId, errorMessage: e instanceof Error ? e.message : String(e) }, "Failed");
    return err("INTERNAL_ERROR", "Failed to create job from Drive folder", 500);
  }
}
