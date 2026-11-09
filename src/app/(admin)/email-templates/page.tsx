import { prisma } from "@/lib/prisma";
import {
  ensureDefaultTemplates,
  REQUIRED_VARIABLES,
  TEMPLATE_VARIABLES,
} from "@/lib/email/default-templates";
import { EMAIL_TYPES, type EmailType } from "@/types/prisma-json";
import { TemplateWorkspace, type EditableTemplate } from "@/components/email/template-editor";

export const dynamic = "force-dynamic";

/**
 * Loads the six templates in EMAIL_TYPES order (auto-seeding any missing type)
 * and attaches the same `variables[]` list that GET /api/email-templates returns.
 */
async function loadTemplates(): Promise<EditableTemplate[]> {
  await ensureDefaultTemplates(prisma);
  const rows = await prisma.emailTemplate.findMany();
  const byType = new Map(rows.map((r) => [r.type, r]));

  const templates: EditableTemplate[] = [];
  for (const type of EMAIL_TYPES) {
    const row = byType.get(type);
    if (!row) continue;
    const required = new Set(REQUIRED_VARIABLES[type as EmailType] ?? []);
    templates.push({
      id: row.id,
      type,
      name: row.name,
      subject: row.subject,
      body: row.body,
      updatedAt: row.updatedAt.toISOString(),
      variables: TEMPLATE_VARIABLES.map((name) => ({ name, required: required.has(name) })),
    });
  }
  return templates;
}

export default async function EmailTemplatesPage() {
  const templates = await loadTemplates();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Email Templates</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Six templates, one per email type. Use <code className="font-mono text-xs">{"{{variable}}"}</code>{" "}
          placeholders; they are filled in at send time.
        </p>
      </div>

      {templates.length === 0 ? (
        <p className="text-sm text-muted-foreground">No templates found.</p>
      ) : (
        <TemplateWorkspace templates={templates} />
      )}
    </div>
  );
}
