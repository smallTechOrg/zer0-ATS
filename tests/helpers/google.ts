/**
 * Google connection helpers for integration tests.
 *
 * seedGoogleConnection() writes GOOGLE_TEST_REFRESH_TOKEN (encrypted) into the
 * OrgSettings singleton so getAuthorizedClient() can refresh a real access
 * token. No-op (returns false) when the env var is empty.
 */
import { prisma } from "@/lib/prisma";
import { encrypt } from "@/lib/crypto";
import { GOOGLE_SCOPES, invalidateClientCache } from "@/lib/google/auth";

export async function seedGoogleConnection(): Promise<boolean> {
  const token = process.env.GOOGLE_TEST_REFRESH_TOKEN?.trim();
  if (!token) return false;
  const data = {
    googleRefreshToken: encrypt(token),
    googleAccessToken: null,
    googleTokenExpiresAt: null,
    googleConnectedEmail: "test-google@example.com",
    googleScopes: JSON.stringify([...GOOGLE_SCOPES]),
    googleConnectedAt: new Date(),
  };
  await prisma.orgSettings.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", ...data },
    update: data,
  });
  invalidateClientCache();
  return true;
}

export async function clearGoogleConnection(): Promise<void> {
  invalidateClientCache();
  await prisma.orgSettings.updateMany({
    where: { id: "singleton" },
    data: {
      googleRefreshToken: null,
      googleAccessToken: null,
      googleTokenExpiresAt: null,
      googleConnectedEmail: null,
      googleScopes: "[]",
      googleConnectedAt: null,
    },
  });
}
