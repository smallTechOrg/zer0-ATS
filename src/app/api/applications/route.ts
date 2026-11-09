import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { aggregateFeedback } from "@/lib/pipeline/feedback-aggregate";
import { PIPELINE_STAGES, HIRING_DECISIONS } from "@/types/prisma-json";

const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 50;

const ListQuerySchema = z.object({
  jobId: z.string().min(1).optional(),
  stage: z.enum(PIPELINE_STAGES).optional(),
  hiringDecision: z.enum(HIRING_DECISIONS).optional(),
  // Phase 5: archived applications are hidden unless explicitly requested.
  includeArchived: z
    .string()
    .optional()
    .transform((v) => v === "true" || v === "1"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

/**
 * GET /api/applications?jobId=&stage=&hiringDecision=&page=1&pageSize=50
 * Kanban / list items per spec/api.md.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const sp = req.nextUrl.searchParams;
  const raw: Record<string, string> = {};
  for (const key of ["jobId", "stage", "hiringDecision", "page", "pageSize"] as const) {
    const v = sp.get(key);
    if (v !== null && v !== "") raw[key] = v;
  }
  // pageSize above the cap is clamped rather than rejected.
  if (raw.pageSize !== undefined && Number(raw.pageSize) > MAX_PAGE_SIZE) {
    raw.pageSize = String(MAX_PAGE_SIZE);
  }

  const parsed = ListQuerySchema.safeParse(raw);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid query parameters", 422, parsed.error.issues);
  }
  const { jobId, stage, hiringDecision, page, pageSize } = parsed.data;

  const where: Prisma.ApplicationWhereInput = {
    ...(jobId !== undefined ? { jobId } : {}),
    ...(stage !== undefined ? { stage } : {}),
    ...(hiringDecision !== undefined ? { hiringDecision } : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.application.count({ where }),
    prisma.application.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        stage: true,
        hiringDecision: true,
        appliedAt: true,
        screeningSentAt: true,
        formFilledAt: true,
        interviewAt: true,
        candidate: {
          select: { id: true, firstName: true, lastName: true, email: true, priority: true },
        },
        job: { select: { id: true, title: true } },
        score: { select: { total: true } },
        feedbacks: { select: { rating: true, criteriaScores: true } },
      },
    }),
  ]);

  const items = rows.map(({ feedbacks, ...row }) => {
    const summary = aggregateFeedback(feedbacks);
    return {
      ...row,
      score: row.score ? { total: row.score.total } : null,
      feedbackSummary: { count: summary.count, averageRating: summary.averageRating },
    };
  });

  return ok({ items, total, page, pageSize });
}
