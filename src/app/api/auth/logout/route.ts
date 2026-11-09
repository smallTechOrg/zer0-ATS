import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/session";
import { ok } from "@/lib/api-response";
import { logger } from "@/lib/logger";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const response = ok({ ok: true });
  const session = await getSessionFromRequest(req, response);
  session.destroy();

  logger.info({ operation: "auth.logout" }, "Admin logged out");
  return response;
}
