/**
 * Global test setup — runs before every test file.
 *
 * Sets all required environment variables before any module is imported,
 * so that config.ts and other modules that read process.env at load time
 * see valid values.
 */

// ── Required env vars ─────────────────────────────────────────────────────────

process.env.DATABASE_PROVIDER = "sqlite";
process.env.DATABASE_URL = "file:./test.db";
process.env.ADMIN_PASSWORD = "test-admin-password";
process.env.SESSION_SECRET = "test-session-secret-that-is-at-least-32-chars";
process.env.OPENAI_BASE_URL = "https://api.openai.com/v1";
process.env.OPENAI_API_KEY = "sk-test-placeholder-key";
process.env.OPENAI_MODEL = "gpt-4o-mini";
process.env.GEMINI_MODEL = "gemini-1.5-flash";
process.env.STORAGE_TYPE = "local";
process.env.UPLOAD_DIR = "./uploads";
process.env.INTERNAL_SECRET = "test-internal-secret";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3100";
process.env.NODE_ENV = "test";
