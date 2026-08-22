"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface FormQuestion {
  id: string;
  text: string;
  required: boolean;
  order: number;
}

interface QuestionEditorProps {
  formId: string;
  question?: FormQuestion; // undefined = new question
  onSaved: () => void;
  onCancel: () => void;
}

export function QuestionEditor({ formId, question, onSaved, onCancel }: QuestionEditorProps) {
  const [text, setText] = useState(question?.text ?? "");
  const [required, setRequired] = useState(question?.required ?? false);
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (!text.trim()) {
      toast.error("Question text is required");
      return;
    }
    setSaving(true);
    try {
      const url = question
        ? `/api/forms/${formId}/questions/${question.id}`
        : `/api/forms/${formId}/questions`;
      const method = question ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text.trim(), required }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error?.message ?? "Save failed");
        return;
      }
      toast.success(question ? "Question updated" : "Question added");
      onSaved();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border rounded-md p-4 space-y-3 bg-muted/30">
      <div className="space-y-1">
        <Label htmlFor="question-text">Question</Label>
        <Input
          id="question-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. Why are you interested in this role?"
          autoFocus
        />
      </div>
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="required"
          checked={required}
          onChange={(e) => setRequired(e.target.checked)}
          className="rounded border-input"
        />
        <Label htmlFor="required" className="font-normal cursor-pointer">
          Required
        </Label>
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={handleSave} disabled={saving}>
          {saving ? "Saving..." : question ? "Update" : "Add Question"}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
