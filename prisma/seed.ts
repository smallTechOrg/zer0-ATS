import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  // ── OrgSettings singleton ──────────────────────────────────────────────────
  await prisma.orgSettings.upsert({
    where: { id: "singleton" },
    update: {},
    create: {
      id: "singleton",
      name: "Zer0-ATS",
    },
  });

  console.log("Seeded OrgSettings singleton.");

  // ── Default email templates ────────────────────────────────────────────────
  // EmailType values: "APPLICATION_RECEIVED" | "SHORTLIST"
  await prisma.emailTemplate.upsert({
    where: { type: "APPLICATION_RECEIVED" },
    update: {},
    create: {
      type: "APPLICATION_RECEIVED",
      name: "Application Received",
      subject: "We received your application for {{role_title}}",
      body: `<p>Hi {{candidate_name}},</p>

<p>Thank you for applying for the <strong>{{role_title}}</strong> position. We have received your application and will be in touch soon.</p>

<p>In the meantime, please take a moment to answer a few screening questions by clicking the link below:</p>

<p><a href="{{form_link}}">Complete Screening Questions</a></p>

<p>Best regards,<br/>The Hiring Team</p>`,
    },
  });

  await prisma.emailTemplate.upsert({
    where: { type: "SHORTLIST" },
    update: {},
    create: {
      type: "SHORTLIST",
      name: "Shortlist",
      subject: "Great news! You have been shortlisted for {{role_title}}",
      body: `<p>Hi {{candidate_name}},</p>

<p>We are pleased to inform you that you have been shortlisted for the <strong>{{role_title}}</strong> position.</p>

<p>We would like to schedule an interview with you. Please use the link below to book a time that works for you:</p>

<p><a href="{{calendly_link}}">Schedule Your Interview</a></p>

<p>We look forward to speaking with you!</p>

<p>Best regards,<br/>The Hiring Team</p>`,
    },
  });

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
