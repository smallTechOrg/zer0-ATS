import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { deleteFile } from "@/lib/files/storage";
import type { ExperienceEntry, EducationEntry } from "@/types/prisma-json";

const UpdateCandidateSchema = z.object({
  phone: z.string().optional(),
  linkedinUrl: z.string().url().optional().nullable(),
  location: z.string().optional().nullable(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

function parseProfileJsonFields(profile: {
  skills: string;
  experienceEntries: string;
  educationEntries: string;
} | null) {
  if (!profile) return null;
  return {
    ...profile,
    skills: JSON.parse(profile.skills) as string[],
    experienceEntries: JSON.parse(profile.experienceEntries) as ExperienceEntry[],
    educationEntries: JSON.parse(profile.educationEntries) as EducationEntry[],
  };
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  const candidate = await prisma.candidate.findUnique({
    where: { id },
    include: {
      profile: true,
      applications: {
        include: {
          job: true,
          score: true,
          stageHistory: { orderBy: { changedAt: "asc" } },
          emailLogs: { orderBy: { sentAt: "desc" } },
          formResponses: true,
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!candidate) {
    return err("NOT_FOUND", `Candidate ${id} not found`, 404);
  }

  return ok({
    ...candidate,
    profile: parseProfileJsonFields(candidate.profile),
  });
}

export async function PUT(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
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

  const parsed = UpdateCandidateSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const existing = await prisma.candidate.findUnique({ where: { id } });
  if (!existing) {
    return err("NOT_FOUND", `Candidate ${id} not found`, 404);
  }

  const candidate = await prisma.candidate.update({
    where: { id },
    data: {
      phone: parsed.data.phone,
      linkedinUrl: parsed.data.linkedinUrl,
      location: parsed.data.location,
    },
    include: { profile: true },
  });

  return ok({
    ...candidate,
    profile: parseProfileJsonFields(candidate.profile),
  });
}

export async function DELETE(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;

  const candidate = await prisma.candidate.findUnique({ where: { id } });
  if (!candidate) {
    return err("NOT_FOUND", `Candidate ${id} not found`, 404);
  }

  // Delete files from storage
  if (candidate.resumeUrl) {
    await deleteFile(candidate.resumeUrl).catch(() => null);
  }
  if (candidate.coverLetterUrl) {
    await deleteFile(candidate.coverLetterUrl).catch(() => null);
  }

  await prisma.candidate.delete({ where: { id } });

  logger.info({ operation: "candidate.delete", candidateId: id }, "Candidate deleted");
  return ok({ deleted: true });
}
