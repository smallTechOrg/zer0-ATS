"use client";

/**
 * Email template workspace: six template cards (EMAIL_TYPES order) and an
 * editor panel for the selected template.
 *
 * NOTE: spec/ui.md names a TipTap body editor. TipTap is not installed and this
 * slice may not add dependencies, so the body is an HTML textarea (as built in
 * Phase 2). Variable insertion happens at the caret of the last-focused field.
 */

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { EMAIL_TYPE_LABELS, type EmailType } from "@/types/prisma-json";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface TemplateVariableInfo {
  name: string;
  required: boolean;
}

/** Shape of one item from GET /api/email-templates. */
export interface EditableTemplate {
  id: string;
  type: EmailType;
  name: string;
  subject: string;
  body: string;
  updatedAt: string;
  variables: TemplateVariableInfo[];
}

interface PreviewResult {
  subject: string;
  html: string;
  missingVariables: string[];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const TYPE_BADGE_CLASSES: Record<EmailType, string> = {
  SCREENING: "bg-blue-100 text-blue-800 border-blue-200",
  SHORTLIST: "bg-purple-100 text-purple-800 border-purple-200",
  REJECTION_PRE_INTERVIEW: "bg-red-100 text-red-800 border-red-200",
  FORM_REMINDER: "bg-sky-100 text-sky-800 border-sky-200",
  INTERVIEW_REMINDER: "bg-orange-100 text-orange-800 border-orange-200",
  REJECTION_POST_INTERVIEW: "bg-rose-100 text-rose-800 border-rose-200",
};

function TypeBadge({ type }: { type: EmailType }) {
  return (
    <Badge variant="outline" className={cn("font-medium", TYPE_BADGE_CLASSES[type])}>
      {type.replace(/_/g, " ")}
    </Badge>
  );
}

function containsVariable(text: string, name: string): boolean {
  return text.includes(`{{${name}}}`);
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

// ─── Editor panel (single template) ───────────────────────────────────────────

export function TemplateEditor({
  template,
  onSaved,
}: {
  template: EditableTemplate;
  onSaved?: (updated: EditableTemplate) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(template.name);
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastFocused = useRef<"subject" | "body">("body");

  const isDirty =
    name !== template.name || subject !== template.subject || body !== template.body;

  const combined = `${subject}\n${body}`;
  const missingRequired = template.variables
    .filter((v) => v.required && !containsVariable(combined, v.name))
    .map((v) => v.name);

  function insertVariable(varName: string) {
    const token = `{{${varName}}}`;
    const target = lastFocused.current;
    const el = target === "subject" ? subjectRef.current : bodyRef.current;
    const current = target === "subject" ? subject : body;
    const setter = target === "subject" ? setSubject : setBody;

    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const next = current.slice(0, start) + token + current.slice(end);
    setter(next);

    // Restore focus + caret after React re-renders.
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  }

  async function handlePreview() {
    setPreviewing(true);
    try {
      const res = await fetch("/api/email-templates/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: template.type, subject, body }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        data?: PreviewResult;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error?.message ?? `Preview failed (${res.status})`);
      }
      setPreview(json.data);
      setPreviewOpen(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Preview failed");
    } finally {
      setPreviewing(false);
    }
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch(`/api/email-templates/${template.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, subject, body }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        data?: Partial<EditableTemplate>;
        error?: { message?: string };
      };
      if (!res.ok) {
        const msg = json.error?.message ?? `Save failed (${res.status})`;
        setSaveError(msg);
        if (res.status !== 422) toast.error(msg);
        return;
      }
      toast.success("Template saved");
      onSaved?.({
        ...template,
        name,
        subject,
        body,
        updatedAt: json.data?.updatedAt ?? new Date().toISOString(),
      });
      router.refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "An unexpected error occurred";
      setSaveError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="text-base">{EMAIL_TYPE_LABELS[template.type]}</CardTitle>
          <TypeBadge type={template.type} />
        </div>
        <CardDescription>
          Body is HTML. Click a variable to insert it at the cursor of the field you last edited.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Variable toolbar */}
        <div>
          <p className="text-xs font-medium text-muted-foreground mb-2">Variables</p>
          <div className="flex flex-wrap gap-2">
            {template.variables.map((v) => {
              const present = containsVariable(combined, v.name);
              const missing = v.required && !present;
              return (
                <button
                  key={v.name}
                  type="button"
                  onClick={() => insertVariable(v.name)}
                  title={
                    v.required
                      ? missing
                        ? "Required for this template — not yet included"
                        : "Required for this template"
                      : "Optional"
                  }
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-xs transition-colors hover:bg-accent",
                    missing
                      ? "border-red-400 text-red-700 bg-red-50"
                      : v.required
                        ? "border-green-400 text-green-800 bg-green-50"
                        : "border-border text-foreground",
                  )}
                >
                  {`{{${v.name}}}`}
                  {v.required && <span aria-label="required">*</span>}
                </button>
              );
            })}
          </div>
          {missingRequired.length > 0 ? (
            <p className="text-xs text-red-600 mt-2">
              Required: {missingRequired.map((m) => `{{${m}}}`).join(", ")} must appear in the subject or body.
            </p>
          ) : (
            <p className="text-xs text-muted-foreground mt-2">* required for this template type</p>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor={`name-${template.id}`}>Template name</Label>
          <Input id={`name-${template.id}`} value={name} onChange={(e) => setName(e.target.value)} />
        </div>

        <div className="space-y-2">
          <Label htmlFor={`subject-${template.id}`}>Subject</Label>
          <Input
            id={`subject-${template.id}`}
            ref={subjectRef}
            value={subject}
            onFocus={() => (lastFocused.current = "subject")}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Email subject (may contain {{variables}})"
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor={`body-${template.id}`}>Body (HTML)</Label>
          <Textarea
            id={`body-${template.id}`}
            ref={bodyRef}
            value={body}
            onFocus={() => (lastFocused.current = "body")}
            onChange={(e) => setBody(e.target.value)}
            rows={14}
            className="font-mono text-sm"
            placeholder="HTML email body — use {{variable}} placeholders"
          />
        </div>

        {saveError && (
          <p role="alert" className="text-sm text-destructive border border-destructive/40 bg-destructive/5 rounded-md px-3 py-2">
            {saveError}
          </p>
        )}

        <div className="flex items-center gap-2">
          <Button onClick={handleSave} disabled={saving || !isDirty}>
            {saving ? "Saving…" : "Save"}
          </Button>
          <Button type="button" variant="outline" onClick={handlePreview} disabled={previewing}>
            {previewing ? "Rendering…" : "Preview"}
          </Button>
          {isDirty && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
        </div>
      </CardContent>

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Preview — {EMAIL_TYPE_LABELS[template.type]}</DialogTitle>
            <DialogDescription>Rendered with sample values. Unsaved edits are included.</DialogDescription>
          </DialogHeader>
          {preview && (
            <div className="space-y-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">Subject</p>
                <p className="text-sm font-semibold">{preview.subject}</p>
              </div>
              {preview.missingVariables.length > 0 && (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  Resolved to empty: {preview.missingVariables.map((m) => `{{${m}}}`).join(", ")}
                </p>
              )}
              <div
                className="border rounded-md p-4 text-sm prose prose-sm max-w-none max-h-[50vh] overflow-auto"
                dangerouslySetInnerHTML={{ __html: preview.html }}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

// ─── Workspace (cards + selected editor) ──────────────────────────────────────

export function TemplateWorkspace({ templates: initial }: { templates: EditableTemplate[] }) {
  const [templates, setTemplates] = useState<EditableTemplate[]>(initial);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selected = selectedId ? templates.find((t) => t.id === selectedId) ?? null : null;

  function handleSaved(updated: EditableTemplate) {
    setTemplates((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {templates.map((t) => {
          const active = t.id === selectedId;
          return (
            <Card key={t.id} className={cn(active && "ring-2 ring-primary")}>
              <CardHeader className="pb-2">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="text-base leading-snug">{t.name}</CardTitle>
                  <TypeBadge type={t.type} />
                </div>
                <CardDescription>{EMAIL_TYPE_LABELS[t.type]}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Subject</p>
                  <p className="text-sm truncate" title={t.subject}>
                    {t.subject}
                  </p>
                </div>
                <p className="text-xs text-muted-foreground line-clamp-2">{stripTags(t.body)}</p>
                <Button
                  size="sm"
                  variant={active ? "secondary" : "outline"}
                  onClick={() => setSelectedId(active ? null : t.id)}
                >
                  {active ? "Close" : "Edit"}
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {selected ? (
        <TemplateEditor key={selected.id} template={selected} onSaved={handleSaved} />
      ) : (
        <p className="text-sm text-muted-foreground">Select a template above to edit it.</p>
      )}
    </div>
  );
}
