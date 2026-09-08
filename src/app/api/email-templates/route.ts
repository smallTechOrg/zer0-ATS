import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/session";
import { ok } from "@/lib/api-response";
import {
  ensureDefaultTemplates,
  REQUIRED_VARIABLES,
  TEMPLATE_VARIABLES,
} from "@/lib/email/default-templates";
import { EMAIL_TYPES, type EmailType } from "@/types/prisma-json";

/** Static per-type variable list the editor toolbar shows. */
function variablesForType(type: EmailType): { name: string; required: boolean }[] {
  const required = REQUIRED_VARIABLES[type] ?? [];
  return TEMPLATE_VARIABLES.map((name) => ({ name, required: required.includes(name) }));
}

/** GET /api/email-templates — all six templates in EMAIL_TYPES order (auto-seeds missing). */
export async function GET(_req: NextRequest): Promise<NextResponse> {
  try {
    await requireAdmin();
  } catch (e) {
    return e as NextResponse;
  }

  await ensureDefaultTemplates(prisma);

  const rows = await prisma.emailTemplate.findMany({
    where: { type: { in: [...EMAIL_TYPES] } },
  });
  const byType = new Map(rows.map((r) => [r.type, r]));

  const data = EMAIL_TYPES.flatMap((type) => {
    const row = byType.get(type);
    if (!row) return [];
    return [
      {
        id: row.id,
        type,
        name: row.name,
        subject: row.subject,
        body: row.body,
        variables: variablesForType(type),
        updatedAt: row.updatedAt,
      },
    ];
  });

  return ok(data);
}
