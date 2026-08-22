import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;
  const start = Date.now();

  const form = await prisma.screeningForm.findUnique({ where: { id } });
  if (!form) {
    return err("NOT_FOUND", `Screening form ${id} not found`, 404);
  }

  const questions = await prisma.formQuestion.findMany({
    where: { formId: id },
    orderBy: { order: "asc" },
  });

  logger.info({ operation: "questions.list", formId: id, durationMs: Date.now() - start }, "Questions fetched");
  return ok(questions);
}

const CreateQuestionSchema = z.object({
  text: z.string().min(1),
  required: z.boolean().optional(),
  order: z.number().int().positive().optional(),
});

export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id } = await ctx.params;
  const start = Date.now();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = CreateQuestionSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const form = await prisma.screeningForm.findUnique({ where: { id } });
  if (!form) {
    return err("NOT_FOUND", `Screening form ${id} not found`, 404);
  }

  let order: number;
  if (parsed.data.order !== undefined) {
    order = parsed.data.order;
  } else {
    const agg = await prisma.formQuestion.aggregate({
      where: { formId: id },
      _max: { order: true },
    });
    order = (agg._max.order ?? 0) + 1;
  }

  const question = await prisma.formQuestion.create({
    data: {
      formId: id,
      text: parsed.data.text,
      required: parsed.data.required ?? false,
      order,
    },
  });

  logger.info({ operation: "question.create", formId: id, questionId: question.id, durationMs: Date.now() - start }, "Question created");
  return ok(question, 201);
}
