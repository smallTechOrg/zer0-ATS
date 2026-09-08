/**
 * Default email templates — one per EmailType (spec/data.md → "EmailTemplate").
 *
 * Seeded by `prisma/seed.ts` and auto-seeded (per missing type) by
 * `GET /api/email-templates` via `ensureDefaultTemplates`. Existing rows are
 * never overwritten so admin edits survive re-seeding.
 */
import type { PrismaClient } from "@prisma/client";
import { EMAIL_TYPES, type EmailType } from "@/types/prisma-json";

/** The seven `{{variable}}` placeholders available to every template. */
export const TEMPLATE_VARIABLES = [
  "candidate_name",
  "first_name",
  "role_title",
  "org_name",
  "form_link",
  "calendly_link",
  "interview_datetime",
] as const;
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number];

/** Variables that MUST appear in `subject + body` for a given type (422 on PUT otherwise). */
export const REQUIRED_VARIABLES: Record<EmailType, string[]> = {
  SCREENING: ["form_link"],
  FORM_REMINDER: ["form_link"],
  SHORTLIST: ["calendly_link"],
  INTERVIEW_REMINDER: ["interview_datetime"],
  REJECTION_PRE_INTERVIEW: [],
  REJECTION_POST_INTERVIEW: [],
};

/** Exact sign-off block appended to every default body (spec/data.md). */
export const SIGN_OFF =
  '<p>Best Regards,<br/>{{org_name}}<br/><a href="https://smalltech.in/">https://smalltech.in/</a><br/><em>replicable success</em></p>';

function paragraphs(...ps: string[]): string {
  return [...ps.map((p) => `<p>${p}</p>`), SIGN_OFF].join("\n");
}

export const DEFAULT_TEMPLATES: Array<{
  type: EmailType;
  name: string;
  subject: string;
  body: string;
}> = [
  {
    type: "SCREENING",
    name: "Screening email",
    subject: "Next Step in Your Application – {{role_title}}",
    body: paragraphs(
      "Hi {{first_name}},",
      'Thank you for applying for the {{role_title}} role at {{org_name}}. As the next step, please fill out this short screening form: <a href="{{form_link}}">{{form_link}}</a>',
      "It should not take more than a few minutes. Shortlisted candidates will receive a link to schedule their interview."
    ),
  },
  {
    type: "SHORTLIST",
    name: "Shortlisting email",
    subject: "You're Shortlisted – {{role_title}} Interview at {{org_name}}",
    body: paragraphs(
      "Hi {{first_name}},",
      'We\'re pleased to let you know that you have been shortlisted for the {{role_title}} role. Please pick a slot for your panel interview here: <a href="{{calendly_link}}">{{calendly_link}}</a>',
      "The interview is about 90 minutes and includes a hands-on session. Looking forward to speaking with you."
    ),
  },
  {
    type: "REJECTION_PRE_INTERVIEW",
    name: "Rejection (pre-interview)",
    subject: "Update on Your Application – {{role_title}}",
    body: paragraphs(
      "Hi {{first_name}},",
      "Thank you for your interest in the {{role_title}} role at {{org_name}}. After reviewing your application, we have decided not to move forward at this time.",
      "We'd be happy to keep your profile in our talent pipeline and reach out when a suitable role opens up. We wish you the best in your search."
    ),
  },
  {
    type: "FORM_REMINDER",
    name: "Screening form reminder",
    subject: "Reminder: Screening Form – {{role_title}}",
    body: paragraphs(
      "Hi {{first_name}},",
      'A quick reminder to complete the screening form for the {{role_title}} role: <a href="{{form_link}}">{{form_link}}</a>',
      "It is short and should not take more than 2 minutes. We can only consider applications once the form is filled."
    ),
  },
  {
    type: "INTERVIEW_REMINDER",
    name: "Interview slot reminder",
    subject: "Reminder: Your {{role_title}} Interview – {{interview_datetime}}",
    body: paragraphs(
      "Hi {{first_name}},",
      "This is a reminder of your panel interview for the {{role_title}} role scheduled for {{interview_datetime}}. Please keep your development environment ready — the session includes building a small MVP live.",
      "If you need to reschedule, use your Calendly confirmation email."
    ),
  },
  {
    type: "REJECTION_POST_INTERVIEW",
    name: "Rejection (post-interview)",
    subject: "Update on Your Application – {{role_title}}",
    body: paragraphs(
      "Hi {{first_name}},",
      "Thank you for taking the time to interview with us for the {{role_title}} role. We really appreciated the effort you put into the session.",
      "After careful consideration, we have decided not to proceed further at this time. We'd be glad to keep your profile in our talent pipeline for future opportunities."
    ),
  },
];

/** Minimal Prisma surface needed so both the app client and the seed client work. */
type TemplateClient = Pick<PrismaClient, "emailTemplate">;

/**
 * Upsert every default template that is missing (by `type`). Existing rows are
 * left untouched. Iterates in EMAIL_TYPES order so createdAt ordering is stable.
 */
export async function ensureDefaultTemplates(prisma: TemplateClient): Promise<void> {
  const byType = new Map(DEFAULT_TEMPLATES.map((t) => [t.type, t]));
  for (const type of EMAIL_TYPES) {
    const tpl = byType.get(type);
    if (!tpl) continue;
    await prisma.emailTemplate.upsert({
      where: { type },
      update: {},
      create: tpl,
    });
  }
}
