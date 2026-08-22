/**
 * Scaffold smoke test — verifies core modules import and initialise correctly.
 * No DB connections, no LLM calls, no network I/O.
 */

import { describe, it, expect } from "vitest";

describe("Scaffold smoke", () => {
  it("config loads and exposes required fields", async () => {
    const { config } = await import("@/lib/config");
    expect(config.ADMIN_PASSWORD).toBe("test-admin-password");
    expect(config.DATABASE_URL).toMatch(/file:.*test.db/);
    expect(config.SESSION_SECRET.length).toBeGreaterThanOrEqual(32);
    expect(config.OPENAI_API_KEY).toBe("sk-test-placeholder-key");
    expect(config.OPENAI_MODEL).toBe("gpt-4o-mini");
  });

  it("logger initialises without error", async () => {
    const { logger, childLogger } = await import("@/lib/logger");
    expect(logger).toBeDefined();
    expect(typeof logger.info).toBe("function");
    const child = childLogger({ requestId: "test-123" });
    expect(child).toBeDefined();
  });

  it("prisma client can be imported (no connection required)", async () => {
    const { prisma } = await import("@/lib/prisma");
    expect(prisma).toBeDefined();
    // Just check the client object has the expected shape
    expect(typeof prisma.$connect).toBe("function");
    expect(typeof prisma.$disconnect).toBe("function");
  });

  it("api-response helpers return correct shapes", async () => {
    const { ok, err } = await import("@/lib/api-response");
    const successRes = ok({ id: "1", name: "test" });
    expect(successRes.status).toBe(200);

    const errRes = err("NOT_FOUND", "Resource not found", 404);
    expect(errRes.status).toBe(404);
  });

  it("renderPrompt replaces template variables", async () => {
    const { renderPrompt } = await import("@/lib/ai/client");
    const template = "Hello {{name}}, your score is {{score}}.";
    const result = renderPrompt(template, { name: "Alice", score: "95" });
    expect(result).toBe("Hello Alice, your score is 95.");
  });

  it("renderPrompt leaves unknown variables as empty string", async () => {
    const { renderPrompt } = await import("@/lib/ai/client");
    const template = "Hello {{name}}, value: {{missing}}.";
    const result = renderPrompt(template, { name: "Bob" });
    expect(result).toBe("Hello Bob, value: .");
  });

  it("prisma-json types are importable", async () => {
    // This is a type-level check; importing ensures no syntax errors
    const types = await import("@/types/prisma-json");
    expect(types).toBeDefined();
  });
});
