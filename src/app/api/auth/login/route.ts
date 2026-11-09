import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/session";
import { ok, err } from "@/lib/api-response";
import { logger } from "@/lib/logger";

const LoginBodySchema = z.object({
  password: z.string().min(1, "Password is required"),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return err("VALIDATION_ERROR", "Request body must be valid JSON", 422);
  }

  const parsed = LoginBodySchema.safeParse(body);
  if (!parsed.success) {
    return err(
      "VALIDATION_ERROR",
      "Invalid request body",
      422,
      parsed.error.issues
    );
  }

  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) {
    logger.error({ operation: "auth.login" }, "ADMIN_PASSWORD not configured");
    return err("INTERNAL_ERROR", "Server misconfiguration", 500);
  }

  if (parsed.data.password !== adminPassword) {
    logger.warn({ operation: "auth.login" }, "Failed login attempt");
    return err("UNAUTHORIZED", "Invalid password", 401);
  }

  const response = ok({ ok: true });
  const session = await getSessionFromRequest(req, response);
  session.isAdmin = true;
  await session.save();

  logger.info({ operation: "auth.login" }, "Admin logged in");
  return response;
}
