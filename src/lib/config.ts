import { z } from "zod";

const configSchema = z
  .object({
    // ── Database ──────────────────────────────────────────────────────────────
    DATABASE_PROVIDER: z.enum(["sqlite", "postgresql"]).default("sqlite"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

    // ── Session auth ──────────────────────────────────────────────────────────
    ADMIN_PASSWORD: z.string().min(1, "ADMIN_PASSWORD is required"),
    SESSION_SECRET: z
      .string()
      .min(32, "SESSION_SECRET must be at least 32 characters"),

    // ── AI — primary (OpenAI-compatible) ──────────────────────────────────────
    OPENAI_BASE_URL: z.string().url().default("https://api.openai.com/v1"),
    OPENAI_API_KEY: z.string().optional(),
    OPENAI_MODEL: z.string().default("gpt-4o-mini"),

    // ── AI — backup (Gemini) ──────────────────────────────────────────────────
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_MODEL: z.string().default("gemini-1.5-flash"),

    // ── File storage ──────────────────────────────────────────────────────────
    STORAGE_TYPE: z.enum(["local", "gcs", "drive"]).default("local"),
    UPLOAD_DIR: z.string().default("./uploads"),

    // ── Google Workspace (Phase 5) — OAuth 2.0 web client (deploy-time) ───────
    // Absent → Google features report "not configured" (distinct from "not connected").
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    // Tests only — see .env.example.
    GOOGLE_TEST_REFRESH_TOKEN: z.string().optional(),
    GOOGLE_TEST_FOLDER_ID: z.string().optional(),
    GOOGLE_TEST_SHEET_ID: z.string().optional(),

    // ── Internal route secret ─────────────────────────────────────────────────
    INTERNAL_SECRET: z.string().min(1, "INTERNAL_SECRET is required"),

    // ── App URL ───────────────────────────────────────────────────────────────
    NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3100"),
  })
  .refine(
    (data) =>
      Boolean(data.OPENAI_API_KEY) || Boolean(data.GEMINI_API_KEY),
    {
      message:
        "At least one of OPENAI_API_KEY or GEMINI_API_KEY must be set",
    }
  )
  .refine(
    (data) =>
      data.STORAGE_TYPE !== "drive" ||
      (Boolean(data.GOOGLE_CLIENT_ID) && Boolean(data.GOOGLE_CLIENT_SECRET)),
    {
      message:
        "STORAGE_TYPE=drive requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
      path: ["STORAGE_TYPE"],
    }
  );

type Config = z.infer<typeof configSchema>;

function loadConfig(): Config {
  const result = configSchema.safeParse(process.env);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  • ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Configuration error — missing or invalid env vars:\n${issues}`);
  }
  return result.data;
}

export const config: Config = loadConfig();

function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * True when both Google OAuth client env vars are present. Reads process.env
 * lazily (not the parsed snapshot) so tests can toggle the vars at runtime.
 */
export function isGoogleConfigured(): boolean {
  return (
    nonEmpty(process.env.GOOGLE_CLIENT_ID) !== null &&
    nonEmpty(process.env.GOOGLE_CLIENT_SECRET) !== null
  );
}

/**
 * The Google OAuth client credentials, or null when not configured. Read
 * lazily from process.env for the same reason as isGoogleConfigured().
 */
export function googleClientCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = nonEmpty(process.env.GOOGLE_CLIENT_ID);
  const clientSecret = nonEmpty(process.env.GOOGLE_CLIENT_SECRET);
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}
