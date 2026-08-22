import { prisma } from "@/lib/prisma";
import { TemplateEditor } from "@/components/email/template-editor";

const DEFAULT_APPLICATION_RECEIVED = {
  subject: "We received your application for {{role_title}}",
  body: `<p>Hi {{candidate_name}},</p>\n\n<p>Thank you for applying for the <strong>{{role_title}}</strong> position. We have received your application and will be in touch soon.</p>\n\n<p>In the meantime, please take a moment to answer a few screening questions:</p>\n\n<p><a href="{{form_link}}">Complete Screening Questions</a></p>\n\n<p>Best regards,<br/>The Hiring Team</p>`,
};

const DEFAULT_SHORTLIST = {
  subject: "Great news! You have been shortlisted for {{role_title}}",
  body: `<p>Hi {{candidate_name}},</p>\n\n<p>We are pleased to inform you that you have been shortlisted for the <strong>{{role_title}}</strong> position.</p>\n\n<p>Please schedule your interview:</p>\n\n<p><a href="{{calendly_link}}">Schedule Your Interview</a></p>\n\n<p>Best regards,<br/>The Hiring Team</p>`,
};

async function getOrSeedTemplates() {
  let templates = await prisma.emailTemplate.findMany({
    orderBy: { type: "asc" },
  });

  if (templates.length === 0) {
    await prisma.emailTemplate.createMany({
      data: [
        {
          type: "APPLICATION_RECEIVED",
          name: "Application Received",
          ...DEFAULT_APPLICATION_RECEIVED,
        },
        {
          type: "SHORTLIST",
          name: "Shortlist",
          ...DEFAULT_SHORTLIST,
        },
      ],
    });
    templates = await prisma.emailTemplate.findMany({ orderBy: { type: "asc" } });
  }

  return templates;
}

export default async function EmailTemplatesPage() {
  const templates = await getOrSeedTemplates();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Email Templates</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Edit the email templates sent to candidates. Use{" "}
          <code className="text-xs bg-muted px-1 rounded">{"{{variable}}"}</code>{" "}
          placeholders for dynamic content.
        </p>
      </div>

      <div className="space-y-6">
        {templates.map((template) => (
          <TemplateEditor key={template.id} template={template} />
        ))}
      </div>
    </div>
  );
}
