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
    STORAGE_TYPE: z.enum(["local", "gcs"]).default("local"),
    UPLOAD_DIR: z.string().default("./uploads"),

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
