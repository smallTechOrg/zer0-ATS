import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import {
  saveFile,
  buildResumeKey,
  buildDriveFilename,
  extensionForMime,
  isDriveKey,
  driveFileIdFromKey,
  DriveFolderNotLinkedError,
  MAX_FILE_SIZE_BYTES,
  ACCEPTED_MIME_TYPES,
} from "@/lib/files/storage";
import { googleErrorResponse } from "@/lib/google/errors";
import { extractText } from "@/lib/extract/text";
import { parseResume } from "@/lib/ai/parse-resume";
import { scoreApplication, MissingProfileError } from "@/lib/ai/score-application";
import { sendActionEmail, EmailActionError } from "@/lib/email/actions";
import { normaliseEmail } from "@/lib/email-normalise";
import { PIPELINE_STAGES, PRIORITIES } from "@/types/prisma-json";

// ─── JSON-string profile columns parsed on the way out ───────────────────────

const PROFILE_JSON_FIELDS = [
  "skills",
  "experienceEntries",
  "educationEntries",
  "programmingLanguages",
  "frameworksTools",
  "certifications",
  "notableProjects",
  "adminEditedFields",
] as const;

function parseProfileJson<T extends Record<string, unknown> | null>(profile: T): T {
  if (!profile) return profile;
  const out: Record<string, unknown> = { ...profile };
  for (const key of PROFILE_JSON_FIELDS) {
    const raw = out[key];
    if (typeof raw === "string") {
      try {
        out[key] = JSON.parse(raw);
      } catch {
        out[key] = [];
      }
    }
  }
  return out as T;
}

// ─── GET /api/candidates ─────────────────────────────────────────────────────

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const { searchParams } = new URL(req.url);
  const jobId = searchParams.get("jobId");
  const stage = searchParams.get("stage");
  const priority = searchParams.get("priority");
  const search = searchParams.get("search");
  const page = Math.max(1, parseInt(searchParams.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(
    100,
    Math.max(1, parseInt(searchParams.get("pageSize") ?? "20", 10) || 20)
  );

  if (stage && !(PIPELINE_STAGES as readonly string[]).includes(stage)) {
    return err(
      "VALIDATION_ERROR",
      `Invalid stage: ${stage}. Expected one of ${PIPELINE_STAGES.join(", ")}`,
      422
    );
  }
  if (priority && !(PRIORITIES as readonly string[]).includes(priority)) {
    return err(
      "VALIDATION_ERROR",
      `Invalid priority: ${priority}. Expected one of ${PRIORITIES.join(", ")}`,
      422
    );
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

  if (priority) {
    where.priority = priority;
  }

  if (search) {
    where.OR = [
      { firstName: { contains: search } },
      { lastName: { contains: search } },
      { email: { contains: search.toLowerCase() } },
    ];
  }

  const [candidates, total] = await Promise.all([
    prisma.candidate.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        profile: {
          select: { currentTitle: true, totalExperienceYears: true, experienceLevel: true },
        },
        applications: {
          select: {
            id: true,
            stage: true,
            jobId: true,
            hiringDecision: true,
            job: { select: { title: true } },
          },
        },
      },
    }),
    prisma.candidate.count({ where }),
  ]);

  return ok({ candidates, total, page, pageSize });
}

// ─── POST /api/candidates ────────────────────────────────────────────────────

const FieldsSchema = z.object({
  jobId: z.string().min(1, "jobId is required"),
  firstName: z.string().trim().min(1, "firstName is required"),
  lastName: z.string().trim().min(1, "lastName is required"),
  email: z.string().trim().min(1, "email is required").email("Invalid email format"),
  phone: z.string().trim().optional(),
  linkedinUrl: z.string().trim().optional(),
  githubUrl: z.string().trim().optional(),
  location: z.string().trim().optional(),
});

type ScreeningEmailResult = { status: "SENT" | "FAILED" | "SKIPPED"; error?: string };

/** Map storage-adapter failures to the spec'd responses; null = not ours. */
function storageErrorResponse(error: unknown, candidateId: string): NextResponse | null {
  if (error instanceof DriveFolderNotLinkedError) {
    return err("DRIVE_FOLDER_NOT_LINKED", error.message, 400);
  }
  const google = googleErrorResponse(error);
  if (google) {
    logger.warn(
      { operation: "candidate.ingest", candidateId, errorMessage: error instanceof Error ? error.message : String(error) },
      "Drive upload failed"
    );
    return google;
  }
  return null;
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  const start = Date.now();
  const warnings: string[] = [];

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return err("VALIDATION_ERROR", "Request must be multipart/form-data", 422);
  }

  // ── Extract + validate fields ────────────────────────────────────────────
  const resumeFile = formData.get("resume");
  const coverLetterFile = formData.get("coverLetter");

  const str = (k: string): string | undefined => {
    const v = formData.get(k);
    return typeof v === "string" ? v : undefined;
  };

  const parsedFields = FieldsSchema.safeParse({
    jobId: str("jobId") ?? "",
    firstName: str("firstName") ?? "",
    lastName: str("lastName") ?? "",
    email: str("email") ?? "",
    phone: str("phone"),
    linkedinUrl: str("linkedinUrl"),
    githubUrl: str("githubUrl"),
    location: str("location"),
  });

  const fieldErrors: string[] = [];
  if (!resumeFile || !(resumeFile instanceof File)) fieldErrors.push("resume file is required");
  if (!parsedFields.success) {
    fieldErrors.push(...parsedFields.error.issues.map((i) => i.message));
  }
  if (fieldErrors.length > 0) {
    return err("VALIDATION_ERROR", fieldErrors.join(", "), 422);
  }

  const fields = parsedFields.data!;
  const email = normaliseEmail(fields.email);
  const resume = resumeFile as File;

  // ── Validate job exists ───────────────────────────────────────────────────
  const job = await prisma.job.findUnique({ where: { id: fields.jobId } });
  if (!job) {
    return err("NOT_FOUND", `Job ${fields.jobId} not found`, 404);
  }

  // ── Validate resume file ─────────────────────────────────────────────────
  if (!(ACCEPTED_MIME_TYPES as readonly string[]).includes(resume.type)) {
    return err(
      "UNSUPPORTED_FILE_TYPE",
      "Unsupported file type. Only PDF and DOCX are accepted.",
      400
    );
  }

  const resumeBuffer = Buffer.from(await resume.arrayBuffer());
  if (resumeBuffer.length > MAX_FILE_SIZE_BYTES) {
    return err("FILE_TOO_LARGE", "Resume file exceeds 10 MB limit", 400);
  }

  // ── Find or create Candidate ─────────────────────────────────────────────
  let candidate = await prisma.candidate.findUnique({ where: { email } });

  if (!candidate) {
    candidate = await prisma.candidate.create({
      data: {
        firstName: fields.firstName,
        lastName: fields.lastName,
        email,
        phone: fields.phone || null,
        linkedinUrl: fields.linkedinUrl || null,
        githubUrl: fields.githubUrl || null,
        location: fields.location || null,
      },
    });
  } else {
    // Fill person fields that are still empty on the existing candidate.
    const fill: Record<string, string> = {};
    if (!candidate.phone && fields.phone) fill.phone = fields.phone;
    if (!candidate.linkedinUrl && fields.linkedinUrl) fill.linkedinUrl = fields.linkedinUrl;
    if (!candidate.githubUrl && fields.githubUrl) fill.githubUrl = fields.githubUrl;
    if (!candidate.location && fields.location) fill.location = fields.location;
    if (Object.keys(fill).length > 0) {
      candidate = await prisma.candidate.update({ where: { id: candidate.id }, data: fill });
    }
  }

  // ── 409 if application exists ─────────────────────────────────────────────
  const existingApp = await prisma.application.findUnique({
    where: { candidateId_jobId: { candidateId: candidate.id, jobId: job.id } },
  });
  if (existingApp) {
    return err("CONFLICT", "Candidate already has an application for this job", 409);
  }

  // ── Save resume file (local path or Drive; Drive replaces the existing file)
  let resumeKey: string;
  try {
    resumeKey = await saveFile(buildResumeKey(candidate.id, resume.name), resumeBuffer, {
      filename: buildDriveFilename(candidate.firstName, candidate.lastName, "Resume", extensionForMime(resume.type)),
      mimeType: resume.type,
      driveFolderId: job.resumesFolderId,
      replaceDriveFileId: candidate.resumeDriveFileId,
    });
  } catch (error) {
    const handled = storageErrorResponse(error, candidate.id);
    if (handled) return handled;
    throw error;
  }
  const resumeDriveFileId = driveFileIdFromKey(resumeKey);

  // ── Extract text (warning on failure) ────────────────────────────────────
  let rawResumeText: string | null = null;
  try {
    rawResumeText = await extractText(resumeBuffer, resume.type);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warnings.push(`Resume text extraction failed: ${message}`);
    logger.warn(
      { operation: "candidate.ingest", candidateId: candidate.id, errorMessage: message },
      "Text extraction failed — candidate created without profile"
    );
  }

  // ── Cover letter (optional) ──────────────────────────────────────────────
  let coverLetterKey: string | null = null;
  let coverLetterDriveFileId: string | null = null;
  let rawCoverLetterText: string | null = null;
  if (coverLetterFile instanceof File) {
    const clBuffer = Buffer.from(await coverLetterFile.arrayBuffer());
    if (clBuffer.length <= MAX_FILE_SIZE_BYTES) {
      try {
        coverLetterKey = await saveFile(buildResumeKey(candidate.id, `cl-${coverLetterFile.name}`), clBuffer, {
          filename: buildDriveFilename(
            candidate.firstName,
            candidate.lastName,
            "Cover Letter",
            extensionForMime(coverLetterFile.type)
          ),
          mimeType: coverLetterFile.type,
          driveFolderId: job.resumesFolderId,
          replaceDriveFileId: candidate.coverLetterDriveFileId,
        });
      } catch (error) {
        const handled = storageErrorResponse(error, candidate.id);
        if (handled) return handled;
        throw error;
      }
      coverLetterDriveFileId = driveFileIdFromKey(coverLetterKey);
      try {
        rawCoverLetterText = await extractText(clBuffer, coverLetterFile.type);
      } catch {
        warnings.push("Cover letter text extraction failed");
      }
    } else {
      warnings.push("Cover letter exceeds 10 MB limit and was not stored");
    }
  }

  await prisma.candidate.update({
    where: { id: candidate.id },
    data: {
      resumeUrl: resumeKey,
      ...(isDriveKey(resumeKey) ? { resumeDriveFileId } : {}),
      ...(coverLetterKey ? { coverLetterUrl: coverLetterKey } : {}),
      ...(coverLetterKey && isDriveKey(coverLetterKey) ? { coverLetterDriveFileId } : {}),
      rawResumeText,
      ...(rawCoverLetterText ? { rawCoverLetterText } : {}),
    },
  });

  // ── Create Application (stage NEW, appliedAt defaults to now) ────────────
  const application = await prisma.application.create({
    data: {
      candidateId: candidate.id,
      jobId: job.id,
      stage: "NEW",
      stageHistory: {
        create: {
          fromStage: null,
          toStage: "NEW",
          note: "Application created",
        },
      },
    },
  });

  // ── AI parse + score ─────────────────────────────────────────────────────
  if (rawResumeText) {
    try {
      await parseResume(candidate.id, { jobTitle: job.title });
      try {
        await scoreApplication(application.id, false);
      } catch (scoreErr) {
        const message = scoreErr instanceof Error ? scoreErr.message : String(scoreErr);
        warnings.push(`AI scoring failed: ${message}`);
        if (!(scoreErr instanceof MissingProfileError)) {
          logger.error(
            { operation: "candidate.ingest", applicationId: application.id, errorMessage: message },
            "AI scoring failed after parse"
          );
        }
      }
    } catch (parseErr) {
      const message = parseErr instanceof Error ? parseErr.message : String(parseErr);
      warnings.push(`AI resume parse failed: ${message}`);
      logger.warn(
        { operation: "candidate.ingest", candidateId: candidate.id, errorMessage: message },
        "AI parse error — profile not created"
      );
    }
  } else {
    warnings.push("No resume text available — AI parse and scoring skipped");
  }

  // ── Screening email: only when the org toggle is on ──────────────────────
  let screeningEmail: ScreeningEmailResult = { status: "SKIPPED" };
  const settings = await prisma.orgSettings.findUnique({
    where: { id: "singleton" },
    select: { autoSendScreeningOnCreate: true },
  });
  if (settings?.autoSendScreeningOnCreate) {
    try {
      const sent = await sendActionEmail(application.id, "SCREENING");
      screeningEmail = sent.ok
        ? { status: "SENT" }
        : { status: "FAILED", error: sent.error ?? "Email send failed" };
    } catch (emailErr) {
      const message =
        emailErr instanceof EmailActionError
          ? emailErr.message
          : emailErr instanceof Error
            ? emailErr.message
            : String(emailErr);
      screeningEmail = { status: "FAILED", error: message };
      logger.warn(
        { operation: "candidate.ingest", applicationId: application.id, errorMessage: message },
        "Auto screening email failed"
      );
    }
  }

  // ── Return result ─────────────────────────────────────────────────────────
  const result = await prisma.application.findUnique({
    where: { id: application.id },
    include: {
      candidate: { include: { profile: true } },
      job: true,
      score: true,
      stageHistory: { orderBy: { changedAt: "asc" } },
    },
  });

  logger.info(
    {
      operation: "candidate.ingest",
      candidateId: candidate.id,
      applicationId: application.id,
      screeningEmail: screeningEmail.status,
      durationMs: Date.now() - start,
    },
    "Candidate ingested"
  );

  const responseApp = result
    ? {
        ...result,
        candidate: {
          ...result.candidate,
          profile: parseProfileJson(result.candidate.profile),
        },
      }
    : null;

  return ok(
    { application: responseApp, warnings, screeningEmail, sheet: { status: "NOT_YET_PUSHED" } },
    201
  );
}
