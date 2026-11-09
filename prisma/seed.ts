import { PrismaClient } from "@prisma/client";
import { ensureDefaultTemplates } from "../src/lib/email/default-templates";

const prisma = new PrismaClient();

async function main() {
  // ── OrgSettings singleton (spec/data.md → "Default Seeds") ────────────────
  await prisma.orgSettings.upsert({
    where: { id: "singleton" },
    update: {},
    create: {
      id: "singleton",
      name: "smallTech",
      autoSendScreeningOnCreate: false,
      timezone: "Asia/Kolkata",
    },
  });

  console.log("Seeded OrgSettings singleton.");

  // ── Default email templates (six, one per EmailType; never overwritten) ──
  await ensureDefaultTemplates(prisma);

  console.log("Seeded default email templates.");
}

main()
  .catch((e) => {
    console.error("Seed failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
