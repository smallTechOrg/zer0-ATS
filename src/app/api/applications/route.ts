import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok } from "@/lib/api-response";

const PIPELINE_STAGES = [
  "APPLIED",
  "SCREENING",
  "SHORTLISTED",
  "INTERVIEW_SCHEDULED",
  "HIRED",
  "REJECTED",
] as const;

type PipelineStage = (typeof PIPELINE_STAGES)[number];

function isPipelineStage(value: string): value is PipelineStage {
  return (PIPELINE_STAGES as readonly string[]).includes(value);
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { searchParams } = req.nextUrl;
  const jobId = searchParams.get("jobId") ?? undefined;
  const stageParam = searchParams.get("stage");

  const stage: PipelineStage | undefined =
    stageParam !== null && isPipelineStage(stageParam) ? stageParam : undefined;

  const applications = await prisma.application.findMany({
    where: {
      ...(jobId !== undefined ? { jobId } : {}),
      ...(stage !== undefined ? { stage } : {}),
    },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      stage: true,
      createdAt: true,
      updatedAt: true,
      candidate: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
        },
      },
      job: {
        select: {
          id: true,
          title: true,
        },
      },
      score: {
        select: {
          total: true,
          skillsScore: true,
          experienceScore: true,
          educationScore: true,
          relevanceScore: true,
        },
      },
    },
  });

  return ok(applications);
}
