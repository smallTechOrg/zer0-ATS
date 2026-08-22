import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

const DEFAULTS = {
  id: "singleton",
  name: "Zer0-ATS",
  calendlyUrl: null,
  smtpHost: null,
  smtpPort: null,
  smtpUser: null,
  smtpPass: null as string | null,
  smtpFromName: null,
  smtpFromEmail: null,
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
  name: z.string().optional(),
  calendlyUrl: z.string().nullable().optional(),
  smtpHost: z.string().nullable().optional(),
  smtpPort: z.number().int().nullable().optional(),
  smtpUser: z.string().nullable().optional(),
  smtpPass: z.string().nullable().optional(),
  smtpFromName: z.string().nullable().optional(),
  smtpFromEmail: z.string().nullable().optional(),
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

  // Only include smtpPass in the write when a non-empty string is provided.
  const passUpdate: { smtpPass?: string } =
    smtpPass && smtpPass.length > 0 ? { smtpPass } : {};

  try {
    const updated = await prisma.orgSettings.upsert({
      where: { id: "singleton" },
      create: {
        id: "singleton",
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
