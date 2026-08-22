import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { scoreApplication } from "@/lib/ai/score-application";
import type { FormAnswer } from "@/types/prisma-json";

interface RouteContext {
  params: Promise<{ token: string }>;
}

const SubmitAnswersSchema = z.object({
  answers: z.array(
    z.object({
      questionId: z.string().min(1),
      answer: z.string(),
    })
  ),
});

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const { token } = await ctx.params;

  const application = await prisma.application.findUnique({
    where: { formToken: token },
    include: {
      candidate: { select: { firstName: true, lastName: true } },
      job: {
        include: {
          screeningForm: {
            include: {
              questions: { orderBy: { order: "asc" } },
            },
          },
        },
      },
      formResponses: { select: { id: true } },
    },
  });

  if (!application) {
    return err("NOT_FOUND", "Form not found — invalid or expired link", 404);
  }

  // Check if already submitted
  if (application.formResponses.length > 0) {
    return NextResponse.json(
      { error: { code: "CONFLICT", message: "Form already submitted" } },
      { status: 409 }
    );
  }

  const form = application.job.screeningForm;
  if (!form || !form.isActive) {
    return err("NOT_FOUND", "No active screening form for this position", 404);
  }

  return ok({
    formTitle: form.title,
    formDescription: form.description,
    questions: form.questions.map((q) => ({
      id: q.id,
      text: q.text,
      required: q.required,
      order: q.order,
    })),
    candidateName: `${application.candidate.firstName} ${application.candidate.lastName}`,
    jobTitle: application.job.title,
  });
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const { token } = await ctx.params;
  const start = Date.now();

  const application = await prisma.application.findUnique({
    where: { formToken: token },
    include: {
      job: {
        include: {
          screeningForm: {
            include: {
              questions: true,
            },
          },
        },
      },
      formResponses: { select: { id: true } },
    },
  });

  if (!application) {
    return err("NOT_FOUND", "Form not found — invalid or expired link", 404);
  }

  // Check if already submitted
  if (application.formResponses.length > 0) {
    return NextResponse.json(
      { error: { code: "CONFLICT", message: "Form already submitted" } },
      { status: 409 }
    );
  }

  const form = application.job.screeningForm;
  if (!form || !form.isActive) {
    return err("NOT_FOUND", "No active screening form for this position", 404);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = SubmitAnswersSchema.safeParse(body);
  if (!parsed.success) {
    return err("VALIDATION_ERROR", "Invalid request body", 422, parsed.error.issues);
  }

  const { answers } = parsed.data;

  // Validate required questions are answered
  const requiredQuestions = form.questions.filter((q) => q.required);
  const answeredIds = new Set(answers.map((a) => a.questionId));
  const missingRequired = requiredQuestions
    .filter((q) => !answeredIds.has(q.id) || (answeredIds.has(q.id) && answers.find((a) => a.questionId === q.id)?.answer.trim() === ""))
    .map((q) => q.text);

  if (missingRequired.length > 0) {
    return err(
      "VALIDATION_ERROR",
      `Required questions not answered: ${missingRequired.join(", ")}`,
      422
    );
  }

  // Create FormResponse
  const formAnswers: FormAnswer[] = answers.map((a) => ({
    questionId: a.questionId,
    answer: a.answer,
  }));

  await prisma.formResponse.create({
    data: {
      formId: form.id,
      applicationId: application.id,
      answers: JSON.stringify(formAnswers),
    },
  });

  // Transition to SCREENING if currently APPLIED
  if (application.stage === "APPLIED") {
    await prisma.$transaction([
      prisma.application.update({
        where: { id: application.id },
        data: { stage: "SCREENING" },
      }),
      prisma.stageHistory.create({
        data: {
          applicationId: application.id,
          fromStage: "APPLIED",
          toStage: "SCREENING",
          note: "Candidate completed screening form",
        },
      }),
    ]);
  }

  // Fire-and-forget AI re-score with form answers
  scoreApplication(application.id, true).catch((err) => {
    logger.warn(
      { operation: "submit.rescore", applicationId: application.id, errorMessage: String(err) },
      "AI re-score after form submission failed"
    );
  });

  logger.info(
    {
      operation: "submit.form",
      applicationId: application.id,
      formId: form.id,
      durationMs: Date.now() - start,
    },
    "Form submitted"
  );

  return ok({ message: "Submitted successfully" });
}
