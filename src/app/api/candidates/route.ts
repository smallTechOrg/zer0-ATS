import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import {
  saveFile,
  buildResumeKey,
  MAX_FILE_SIZE_BYTES,
  ACCEPTED_MIME_TYPES,
} from "@/lib/files/storage";
import { extractText, TextExtractionError } from "@/lib/extract/text";
import { parseResume, AiParseError, ParseValidationError } from "@/lib/ai/parse-resume";
import { scoreApplication, MissingProfileError } from "@/lib/ai/score-application";
import { sendEmail } from "@/lib/email/send-email";

const PIPELINE_STAGES = [
  "APPLIED",
  "SCREENING",
  "SHORTLISTED",
  "INTERVIEW_SCHEDULED",
  "HIRED",
  "REJECTED",
] as const;

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { searchParams } = new URL(req.url);
  const jobId = searchParams.get("jobId");
  const stage = searchParams.get("stage");
  const search = searchParams.get("search");
  const page = Math.max(1, parseInt(searchParams.get("page") ?? "1", 10));
  const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get("pageSize") ?? "20", 10)));

  if (stage && !PIPELINE_STAGES.includes(stage as typeof PIPELINE_STAGES[number])) {
    return err("VALIDATION_ERROR", `Invalid stage: ${stage}`, 422);
  }

  const where: Record<string, unknown> = {};

  if (jobId || stage) {
    where.applications = {
      some: {
        ...(jobId ? { jobId } : {}),
        ...(stage ? { stage } : {}),
      },
    };
  }

  if (search) {
    where.OR = [
      { firstName: { contains: search, mode: "insensitive" } },
      { lastName: { contains: search, mode: "insensitive" } },
      { email: { contains: search, mode: "insensitive" } },
    ];
  }

  const [candidates, total] = await Promise.all([
    prisma.candidate.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        profile: { select: { currentTitle: true, totalExperienceYears: true } },
        applications: {
          select: { id: true, stage: true, jobId: true, job: { select: { title: true } } },
        },
      },
    }),
    prisma.candidate.count({ where }),
  ]);

  return ok({ candidates, total, page, pageSize });
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const start = Date.now();
  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return err("VALIDATION_ERROR", "Request must be multipart/form-data", 422);
  }

  // ── Extract fields ────────────────────────────────────────────────────────
  const resumeFile = formData.get("resume");
  const coverLetterFile = formData.get("coverLetter");
  const jobId = formData.get("jobId")?.toString();
  const firstName = formData.get("firstName")?.toString();
  const lastName = formData.get("lastName")?.toString();
  const email = formData.get("email")?.toString();
  const phone = formData.get("phone")?.toString();
  const linkedinUrl = formData.get("linkedinUrl")?.toString();

  // Basic validation
  const fieldErrors: string[] = [];
  if (!resumeFile || !(resumeFile instanceof File)) fieldErrors.push("resume file is required");
  if (!jobId) fieldErrors.push("jobId is required");
  if (!firstName) fieldErrors.push("firstName is required");
  if (!lastName) fieldErrors.push("lastName is required");
  if (!email) fieldErrors.push("email is required");

  if (fieldErrors.length > 0) {
    return err("VALIDATION_ERROR", fieldErrors.join(", "), 422);
  }

  // Email format check
  const emailSchema = z.string().email();
  if (!emailSchema.safeParse(email).success) {
    return err("VALIDATION_ERROR", "Invalid email format", 422);
  }

  // ── Validate job exists ───────────────────────────────────────────────────
  const job = await prisma.job.findUnique({ where: { id: jobId! } });
  if (!job) {
    return err("NOT_FOUND", `Job ${jobId} not found`, 404);
  }

  // ── Validate resume file ─────────────────────────────────────────────────
  const resume = resumeFile as File;
  if (!ACCEPTED_MIME_TYPES.includes(resume.type as typeof ACCEPTED_MIME_TYPES[number])) {
    return err(
      "VALIDATION_ERROR",
      `Unsupported file type. Only PDF and DOCX are accepted.`,
      422
    );
  }

  const resumeBuffer = Buffer.from(await resume.arrayBuffer());
  if (resumeBuffer.length > MAX_FILE_SIZE_BYTES) {
    return err("VALIDATION_ERROR", "Resume file exceeds 10 MB limit", 422);
  }

  // ── Upsert Candidate ─────────────────────────────────────────────────────
  // Check if a candidate with this email already exists
  let candidate = await prisma.candidate.findUnique({
    where: { email: email! },
  });

  if (!candidate) {
    candidate = await prisma.candidate.create({
      data: {
        firstName: firstName!,
        lastName: lastName!,
        email: email!,
        phone: phone ?? null,
        linkedinUrl: linkedinUrl ?? null,
      },
    });
  }

  // Check for existing application for this candidate+job
  const existingApp = await prisma.application.findUnique({
    where: { candidateId_jobId: { candidateId: candidate.id, jobId: jobId! } },
  });
  if (existingApp) {
    return err(
      "CONFLICT",
      `Candidate already has an application for this job`,
      409
    );
  }

  // ── Save resume file ─────────────────────────────────────────────────────
  const resumeKey = buildResumeKey(candidate.id, resume.name);
  await saveFile(resumeKey, resumeBuffer);

  // ── Extract text ─────────────────────────────────────────────────────────
  let rawResumeText: string | null = null;
  try {
    rawResumeText = await extractText(resumeBuffer, resume.type);
  } catch (error) {
    if (error instanceof TextExtractionError) {
      logger.warn(
        { operation: "candidate.ingest", candidateId: candidate.id, errorMessage: error.message },
        "Text extraction failed — candidate created without profile"
      );
    }
  }

  // ── Handle cover letter ──────────────────────────────────────────────────
  let coverLetterKey: string | null = null;
  let rawCoverLetterText: string | null = null;
  if (coverLetterFile instanceof File) {
    const clBuffer = Buffer.from(await coverLetterFile.arrayBuffer());
    if (clBuffer.length <= MAX_FILE_SIZE_BYTES) {
      coverLetterKey = buildResumeKey(candidate.id, `cl-${coverLetterFile.name}`);
      await saveFile(coverLetterKey, clBuffer);
      try {
        rawCoverLetterText = await extractText(clBuffer, coverLetterFile.type);
      } catch {
        // non-fatal
      }
    }
  }

  // Update candidate with file info
  await prisma.candidate.update({
    where: { id: candidate.id },
    data: {
      resumeUrl: resumeKey,
      coverLetterUrl: coverLetterKey,
      rawResumeText,
      rawCoverLetterText,
    },
  });

  // ── Create Application ───────────────────────────────────────────────────
  const application = await prisma.application.create({
    data: {
      candidateId: candidate.id,
      jobId: jobId!,
      stage: "APPLIED",
      stageHistory: {
        create: {
          fromStage: null,
          toStage: "APPLIED",
          note: "Application created",
        },
      },
    },
  });

  // ── Send APPLICATION_RECEIVED email (P2-2 — fire and forget) ────────────
  sendEmail(application.id, "APPLICATION_RECEIVED").catch((emailErr) => {
    logger.warn(
      { operation: "candidate.ingest", applicationId: application.id, errorMessage: String(emailErr) },
      "APPLICATION_RECEIVED email failed"
    );
  });

  // ── AI Parse + Score (fire-and-forget with logging) ──────────────────────
  if (rawResumeText) {
    try {
      await parseResume(candidate.id);
      try {
        await scoreApplication(application.id, false);
      } catch (scoreErr) {
        if (!(scoreErr instanceof MissingProfileError)) {
          logger.error(
            { operation: "candidate.ingest", applicationId: application.id, errorMessage: String(scoreErr) },
            "AI scoring failed after parse"
          );
        }
      }
    } catch (parseErr) {
      if (
        !(parseErr instanceof AiParseError) &&
        !(parseErr instanceof ParseValidationError)
      ) {
        logger.error(
          { operation: "candidate.ingest", candidateId: candidate.id, errorMessage: String(parseErr) },
          "AI parse failed"
        );
      } else {
        logger.warn(
          { operation: "candidate.ingest", candidateId: candidate.id, errorMessage: String(parseErr) },
          "AI parse error — profile not created"
        );
      }
    }
  }

  // ── Return result ─────────────────────────────────────────────────────────
  const result = await prisma.application.findUnique({
    where: { id: application.id },
    include: {
      candidate: { include: { profile: true } },
      job: true,
      score: true,
      stageHistory: true,
    },
  });

  logger.info(
    {
      operation: "candidate.ingest",
      candidateId: candidate.id,
      applicationId: application.id,
      durationMs: Date.now() - start,
    },
    "Candidate ingested"
  );

  return ok(result, 201);
}
