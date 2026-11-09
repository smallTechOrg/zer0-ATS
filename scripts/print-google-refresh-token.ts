/**
 * Print the decrypted Google refresh token stored in OrgSettings.
 *
 * TEST SETUP ONLY: connect Google once locally (Settings → Connect Google),
 * then copy the printed value into GOOGLE_TEST_REFRESH_TOKEN of .env so the
 * Google-touching tests run. Never commit the output.
 *
 *   pnpm tsx --env-file=.env scripts/print-google-refresh-token.ts
 */
import { PrismaClient } from "@prisma/client";
import { decrypt } from "../src/lib/crypto";

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const row = await prisma.orgSettings.findUnique({ where: { id: "singleton" } });
    if (!row?.googleRefreshToken) {
      console.error("No Google connection stored — connect Google in Settings first.");
      process.exitCode = 1;
      return;
    }
    console.error(`Connected account: ${row.googleConnectedEmail ?? "(unknown)"}`);
    process.stdout.write(`${decrypt(row.googleRefreshToken)}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
