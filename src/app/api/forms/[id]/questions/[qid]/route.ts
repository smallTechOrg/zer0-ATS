import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

interface RouteContext {
  params: Promise<{ id: string; qid: string }>;
}

const UpdateQuestionSchema = z.object({
  text: z.string().min(1).optional(),
  required: z.boolean().optional(),
  order: z.number().int().positive().optional(),
});

export async function PUT(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id, qid } = await ctx.params;
  const start = Date.now();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = UpdateQuestionSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const question = await prisma.formQuestion.findUnique({ where: { id: qid } });
  if (!question || question.formId !== id) {
    return err("NOT_FOUND", `Question ${qid} not found in form ${id}`, 404);
  }

  const updated = await prisma.formQuestion.update({
    where: { id: qid },
    data: parsed.data,
  });

  logger.info({ operation: "question.update", formId: id, questionId: qid, durationMs: Date.now() - start }, "Question updated");
  return ok(updated);
}

export async function DELETE(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { id, qid } = await ctx.params;
  const start = Date.now();

  const question = await prisma.formQuestion.findUnique({ where: { id: qid } });
  if (!question || question.formId !== id) {
    return err("NOT_FOUND", `Question ${qid} not found in form ${id}`, 404);
  }

  await prisma.$transaction(async (tx) => {
    await tx.formQuestion.delete({ where: { id: qid } });

    const remaining = await tx.formQuestion.findMany({
      where: { formId: id },
      orderBy: { order: "asc" },
    });

    for (let i = 0; i < remaining.length; i++) {
      await tx.formQuestion.update({
        where: { id: remaining[i].id },
        data: { order: i + 1 },
      });
    }
  });

  logger.info({ operation: "question.delete", formId: id, questionId: qid, durationMs: Date.now() - start }, "Question deleted and siblings compacted");
  return new NextResponse(null, { status: 204 });
}
