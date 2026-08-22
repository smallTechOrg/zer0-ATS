import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma: PrismaClient =
  globalForPrisma.prisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === "development"
        ? ["query", "error", "warn"]
        : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

/**
 * Disconnect and create a fresh PrismaClient.
 * Used in tests between test files to reset connection state.
 */
export async function resetPrisma(): Promise<PrismaClient> {
  await prisma.$disconnect();
  const fresh = new PrismaClient();
  globalForPrisma.prisma = fresh;
  return fresh;
}
