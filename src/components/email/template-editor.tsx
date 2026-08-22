"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

interface EmailTemplate {
  id: string;
  type: string;
  name: string;
  subject: string;
  body: string;
}

interface TemplateEditorProps {
  template: EmailTemplate;
}

const VARIABLE_INFO: Record<string, { vars: string[]; description: string }> = {
  APPLICATION_RECEIVED: {
    vars: ["candidate_name", "role_title", "form_link"],
    description: "Sent automatically when a candidate applies.",
  },
  SHORTLIST: {
    vars: ["candidate_name", "role_title", "calendly_link"],
    description: "Sent when a candidate is moved to Shortlisted.",
  },
};

export function TemplateEditor({ template }: TemplateEditorProps) {
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [name, setName] = useState(template.name);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);

  const info = VARIABLE_INFO[template.type] ?? { vars: [], description: "" };

  async function handleSave() {
    setSaving(true);
    try {
      const res = await fetch(`/api/email-templates/${template.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, subject, body }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error?.message ?? "Save failed");
        return;
      }
      toast.success("Template saved");
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setSaving(false);
    }
  }

  function insertVariable(v: string) {
    setBody((prev) => prev + `{{${v}}}`);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{template.type.replace(/_/g, " ")}</CardTitle>
        <p className="text-sm text-muted-foreground">{info.description}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Available variables */}
        <div>
          <p className="text-xs font-medium text-muted-foreground mb-2">Available variables (click to insert into body):</p>
          <div className="flex flex-wrap gap-2">
            {info.vars.map((v) => (
              <Badge
                key={v}
                variant="outline"
                className="cursor-pointer hover:bg-accent"
                onClick={() => insertVariable(v)}
              >
                {`{{${v}}}`}
              </Badge>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor={`name-${template.id}`}>Template Name</Label>
          <Input
            id={`name-${template.id}`}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor={`subject-${template.id}`}>Subject Line</Label>
          <Input
            id={`subject-${template.id}`}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Email subject (may contain {{variables}})"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor={`body-${template.id}`}>HTML Body</Label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setPreview(!preview)}
            >
              {preview ? "Edit" : "Preview"}
            </Button>
          </div>
          {preview ? (
            <div
              className="border rounded-md p-4 min-h-[200px] text-sm prose max-w-none"
              dangerouslySetInnerHTML={{ __html: body }}
            />
          ) : (
            <Textarea
              id={`body-${template.id}`}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={10}
              className="font-mono text-sm"
              placeholder="HTML email body — use {{variable}} placeholders"
            />
          )}
        </div>

        <div className="flex gap-2">
          <Button onClick={handleSave} disabled={saving}>
            {saving ? "Saving..." : "Save Template"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
