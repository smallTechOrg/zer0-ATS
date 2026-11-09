import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import Papa from "papaparse";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { normaliseEmail } from "@/lib/email-normalise";
import { sendActionEmail } from "@/lib/email/actions";

// CSV header: firstName,lastName,email,phone,linkedinUrl,githubUrl,location
interface CsvRow {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  location?: string;
}

const EmailSchema = z.string().email();

function opt(v: string | undefined): string | null {
  const t = v?.trim();
  return t ? t : null;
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

  const csvFile = formData.get("csv");
  const jobId = formData.get("jobId")?.toString();

  if (!csvFile || !(csvFile instanceof File)) {
    return err("VALIDATION_ERROR", "csv file is required", 422);
  }
  if (!jobId) {
    return err("VALIDATION_ERROR", "jobId is required", 422);
  }

  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) {
    return err("NOT_FOUND", `Job ${jobId} not found`, 404);
  }

  // Parse CSV
  const csvText = await csvFile.text();
  const parseResult = Papa.parse<CsvRow>(csvText, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  });

  if (parseResult.errors.length > 0 && parseResult.data.length === 0) {
    return err("VALIDATION_ERROR", "CSV parsing failed", 422, parseResult.errors);
  }

  const settings = await prisma.orgSettings.findUnique({
    where: { id: "singleton" },
    select: { autoSendScreeningOnCreate: true },
  });
  const autoSend = settings?.autoSendScreeningOnCreate ?? false;

  const rows = parseResult.data;
  let created = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNum = i + 2; // 1-indexed, +1 for header

    const firstName = row.firstName?.trim();
    const lastName = row.lastName?.trim();
    const rawEmail = row.email?.trim();

    if (!firstName || !lastName || !rawEmail) {
      errors.push(`Row ${rowNum}: firstName, lastName, and email are required`);
      continue;
    }

    const email = normaliseEmail(rawEmail);
    if (!EmailSchema.safeParse(email).success) {
      errors.push(`Row ${rowNum}: invalid email "${email}"`);
      continue;
    }

    try {
      // Find or create the candidate (may already exist for a different job).
      let candidate = await prisma.candidate.findUnique({ where: { email } });
      if (!candidate) {
        candidate = await prisma.candidate.create({
          data: {
            firstName,
            lastName,
            email,
            phone: opt(row.phone),
            linkedinUrl: opt(row.linkedinUrl),
            githubUrl: opt(row.githubUrl),
            location: opt(row.location),
          },
        });
      } else {
        const fill: Record<string, string> = {};
        const phone = opt(row.phone);
        const linkedinUrl = opt(row.linkedinUrl);
        const githubUrl = opt(row.githubUrl);
        const location = opt(row.location);
        if (!candidate.phone && phone) fill.phone = phone;
        if (!candidate.linkedinUrl && linkedinUrl) fill.linkedinUrl = linkedinUrl;
        if (!candidate.githubUrl && githubUrl) fill.githubUrl = githubUrl;
        if (!candidate.location && location) fill.location = location;
        if (Object.keys(fill).length > 0) {
          candidate = await prisma.candidate.update({ where: { id: candidate.id }, data: fill });
        }
      }

      // Skip when an application already exists for this candidate+job.
      const existingApp = await prisma.application.findUnique({
        where: { candidateId_jobId: { candidateId: candidate.id, jobId } },
      });
      if (existingApp) {
        skipped++;
        continue;
      }

      const application = await prisma.application.create({
        data: {
          candidateId: candidate.id,
          jobId,
          stage: "NEW",
          stageHistory: {
            create: {
              fromStage: null,
              toStage: "NEW",
              note: "Imported via CSV",
            },
          },
        },
      });
      created++;

      // Screening email only when the org toggle is on; a failure is recorded
      // per row but never aborts the batch.
      if (autoSend) {
        try {
          const sent = await sendActionEmail(application.id, "SCREENING");
          if (!sent.ok) {
            errors.push(
              `Row ${rowNum}: screening email failed — ${sent.error ?? "unknown error"}`
            );
          }
        } catch (emailErr) {
          const message = emailErr instanceof Error ? emailErr.message : String(emailErr);
          errors.push(`Row ${rowNum}: screening email failed — ${message}`);
          logger.warn(
            { operation: "candidates.import", applicationId: application.id, errorMessage: message },
            "Auto screening email failed for CSV import row"
          );
        }
      }
    } catch (e) {
      errors.push(`Row ${rowNum}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  logger.info(
    {
      operation: "candidates.import",
      jobId,
      created,
      skipped,
      errors: errors.length,
      autoSend,
      durationMs: Date.now() - start,
    },
    "CSV import complete"
  );

  return ok({ created, skipped, errors });
}
