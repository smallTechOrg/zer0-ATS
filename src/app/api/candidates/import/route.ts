import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import Papa from "papaparse";

// Row shape from CSV
interface CsvRow {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  linkedinUrl?: string;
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

  // Validate job exists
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

  const rows = parseResult.data;
  let created = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNum = i + 2; // 1-indexed, +1 for header

    const firstName = row.firstName?.trim();
    const lastName = row.lastName?.trim();
    const email = row.email?.trim().toLowerCase();

    if (!firstName || !lastName || !email) {
      errors.push(`Row ${rowNum}: firstName, lastName, and email are required`);
      continue;
    }

    // Basic email validation
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.push(`Row ${rowNum}: invalid email "${email}"`);
      continue;
    }

    try {
      // Check if candidate with this email already has an application for this job
      const existingApp = await prisma.application.findFirst({
        where: {
          jobId,
          candidate: { email },
        },
      });

      if (existingApp) {
        skipped++;
        continue;
      }

      // Upsert candidate (may already exist for a different job)
      let candidate = await prisma.candidate.findUnique({ where: { email } });
      if (!candidate) {
        candidate = await prisma.candidate.create({
          data: {
            firstName,
            lastName,
            email,
            phone: row.phone?.trim() || null,
            linkedinUrl: row.linkedinUrl?.trim() || null,
          },
        });
      }

      // Create application
      const application = await prisma.application.create({
        data: {
          candidateId: candidate.id,
          jobId,
          stage: "APPLIED",
          stageHistory: {
            create: {
              fromStage: null,
              toStage: "APPLIED",
              note: "Imported via CSV",
            },
          },
        },
      });

      // Fire-and-forget APPLICATION_RECEIVED email
      // Dynamic import to avoid circular dependency issues at test time
      import("@/lib/email/send-email").then(({ sendEmail }) => {
        sendEmail(application.id, "APPLICATION_RECEIVED").catch((e) => {
          logger.warn(
            { operation: "candidates.import", applicationId: application.id, errorMessage: String(e) },
            "APPLICATION_RECEIVED email failed for CSV import row"
          );
        });
      }).catch(() => {
        // ignore import errors
      });

      created++;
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
      durationMs: Date.now() - start,
    },
    "CSV import complete"
  );

  return ok({ created, skipped, errors });
}
