import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

const DEFAULTS = {
  id: "singleton",
  name: "smallTech",
  calendlyUrl: null,
  smtpHost: null,
  smtpPort: null,
  smtpUser: null,
  smtpPass: null as string | null,
  smtpFromName: null,
  smtpFromEmail: null,
  autoSendScreeningOnCreate: false,
  timezone: "Asia/Kolkata",
  hiringRootFolderId: null,
  updatedAt: new Date(0),
} as const;

/**
 * Redact smtpPass: replace a non-empty string with the masked sentinel,
 * and return null for null / empty string.
 */
function redactPass<T extends { smtpPass: string | null }>(
  row: T
): Omit<T, "smtpPass"> & { smtpPass: string | null } {
  const { smtpPass, ...rest } = row;
  return {
    ...rest,
    smtpPass: smtpPass ? "••••" : null,
  };
}

/** Accept a bare Drive ID or any Drive URL; returns the first ID-looking token. */
function extractFileId(input: string): string | null {
  const match = input.match(/[-\w]{25,}/);
  return match ? match[0] : null;
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// GET /api/settings
// ---------------------------------------------------------------------------

export async function GET(_req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (response) {
    return response as NextResponse;
  }

  const log = logger.child({ route: "GET /api/settings" });

  try {
    const row = await prisma.orgSettings.findUnique({
      where: { id: "singleton" },
    });

    if (!row) {
      log.debug("No OrgSettings row found; returning defaults");
      return ok(redactPass({ ...DEFAULTS, smtpPass: null }));
    }

    return ok(redactPass(row));
  } catch (error) {
    log.error({ error }, "Failed to fetch OrgSettings");
    return err("INTERNAL_ERROR", "Failed to fetch settings", 500);
  }
}

// ---------------------------------------------------------------------------
// PUT /api/settings
// ---------------------------------------------------------------------------

const PutSchema = z.object({
  name: z.string().min(1).optional(),
  calendlyUrl: z.string().url().nullable().optional(),
  smtpHost: z.string().nullable().optional(),
  smtpPort: z.number().int().min(1).max(65535).nullable().optional(),
  smtpUser: z.string().nullable().optional(),
  smtpPass: z.string().nullable().optional(),
  smtpFromName: z.string().nullable().optional(),
  smtpFromEmail: z.string().email().nullable().optional(),
  autoSendScreeningOnCreate: z.boolean().optional(),
  timezone: z
    .string()
    .min(1)
    .refine(isValidTimeZone, { message: "Unknown IANA timezone" })
    .optional(),
  hiringRootFolderId: z
    .string()
    .transform((s, ctx) => {
      const trimmed = s.trim();
      if (trimmed === "") return null;
      const id = extractFileId(trimmed);
      if (!id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "hiringRootFolderId must be a Drive folder ID or Drive URL",
        });
        return z.NEVER;
      }
      return id;
    })
    .nullable()
    .optional(),
});

export async function PUT(req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (response) {
    return response as NextResponse;
  }

  const log = logger.child({ route: "PUT /api/settings" });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = PutSchema.safeParse(body);
  if (!parsed.success) {
    return err(
      "VALIDATION_ERROR",
      "Invalid request body",
      422,
      parsed.error.flatten()
    );
  }

  const { smtpPass, ...otherFields } = parsed.data;

  // Only include smtpPass in the write when a non-empty string is provided
  // (empty string = leave unchanged; null = clear).
  const passUpdate: { smtpPass?: string | null } =
    smtpPass === null ? { smtpPass: null } : smtpPass ? { smtpPass } : {};

  try {
    const updated = await prisma.orgSettings.upsert({
      where: { id: "singleton" },
      create: {
        id: "singleton",
        name: DEFAULTS.name,
        ...otherFields,
        ...passUpdate,
      },
      update: {
        ...otherFields,
        ...passUpdate,
      },
    });

    log.info("OrgSettings upserted");
    return ok(redactPass(updated));
  } catch (error) {
    log.error({ error }, "Failed to upsert OrgSettings");
    return err("INTERNAL_ERROR", "Failed to save settings", 500);
  }
}
