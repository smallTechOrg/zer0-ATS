import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";
import { extractFileId } from "@/lib/google/drive";
import { getConnectionSummary, type ConnectionSummary } from "@/lib/google/auth";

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

/** The public settings shape: no SMTP password, no Google tokens. */
interface SettingsRow {
  id: string;
  name: string;
  calendlyUrl: string | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  smtpPass: string | null;
  smtpFromName: string | null;
  smtpFromEmail: string | null;
  autoSendScreeningOnCreate: boolean;
  timezone: string;
  hiringRootFolderId: string | null;
  updatedAt: Date;
}

function toResponse(row: SettingsRow, google: ConnectionSummary) {
  return {
    id: row.id,
    name: row.name,
    calendlyUrl: row.calendlyUrl,
    smtpHost: row.smtpHost,
    smtpPort: row.smtpPort,
    smtpUser: row.smtpUser,
    // Redact: non-empty → masked sentinel; null / empty → null.
    smtpPass: row.smtpPass ? "••••" : null,
    smtpFromName: row.smtpFromName,
    smtpFromEmail: row.smtpFromEmail,
    autoSendScreeningOnCreate: row.autoSendScreeningOnCreate,
    timezone: row.timezone,
    hiringRootFolderId: row.hiringRootFolderId,
    google,
    updatedAt: row.updatedAt,
  };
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
    const [row, google] = await Promise.all([
      prisma.orgSettings.findUnique({ where: { id: "singleton" } }),
      getConnectionSummary(),
    ]);

    if (!row) {
      log.debug("No OrgSettings row found; returning defaults");
      return ok(toResponse({ ...DEFAULTS }, google));
    }

    return ok(toResponse(row, google));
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

  // Google connection fields are managed only by the OAuth routes.
  if (typeof body === "object" && body !== null) {
    const googleKeys = Object.keys(body).filter((k) => k.startsWith("google"));
    if (googleKeys.length > 0) {
      return err(
        "VALIDATION_ERROR",
        "Google connection fields cannot be set via settings; use /api/google/oauth/start",
        422,
        { fields: googleKeys }
      );
    }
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
    return ok(toResponse(updated, await getConnectionSummary()));
  } catch (error) {
    log.error({ error }, "Failed to upsert OrgSettings");
    return err("INTERNAL_ERROR", "Failed to save settings", 500);
  }
}
