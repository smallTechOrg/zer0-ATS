"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Pencil, X } from "lucide-react";
import { toDatetimeLocal } from "@/components/applications/stage-select";

type DateValue = Date | string | null | undefined;

interface TimelineDatesProps {
  applicationId: string;
  appliedAt: DateValue;
  screeningSentAt: DateValue;
  formFilledAt: DateValue;
  interviewAt: DateValue;
  decidedAt: DateValue;
}

type EditableField = "appliedAt" | "screeningSentAt" | "formFilledAt" | "interviewAt";

const INPUT_CLASS =
  "h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function toDateLocal(value: DateValue): string {
  return toDatetimeLocal(value).slice(0, 10);
}

function display(value: DateValue, withTime: boolean): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return withTime ? d.toLocaleString() : d.toLocaleDateString();
}

interface RowProps {
  label: string;
  field: EditableField;
  value: DateValue;
  withTime?: boolean;
  nullable?: boolean;
  onSave: (field: EditableField, iso: string | null) => Promise<void>;
}

function DateRow({ label, field, value, withTime = false, nullable = true, onSave }: RowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  function start() {
    setDraft(withTime ? toDatetimeLocal(value) : toDateLocal(value));
    setEditing(true);
  }

  async function save() {
    if (!draft && !nullable) {
      toast.error(`${label} is required`);
      return;
    }
    setSaving(true);
    try {
      await onSave(field, draft ? new Date(draft).toISOString() : null);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="text-muted-foreground shrink-0">{label}</span>
      {editing ? (
        <div className="flex items-center gap-1">
          <input
            type={withTime ? "datetime-local" : "date"}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className={INPUT_CLASS}
          />
          <Button size="sm" variant="secondary" className="h-8 px-2" onClick={save} disabled={saving}>
            {saving ? "…" : "Save"}
          </Button>
          <button
            type="button"
            aria-label="Cancel"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => setEditing(false)}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={start}
          className="flex items-center gap-1 text-right hover:underline"
          title={`Edit ${label.toLowerCase()}`}
        >
          <span>{display(value, withTime)}</span>
          <Pencil className="h-3 w-3 text-muted-foreground" />
        </button>
      )}
    </div>
  );
}

export function TimelineDates(props: TimelineDatesProps) {
  const router = useRouter();

  async function save(field: EditableField, iso: string | null) {
    try {
      const res = await fetch(`/api/applications/${props.applicationId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [field]: iso }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error?.message ?? "Failed to save date");
        throw new Error("save failed");
      }
      toast.success("Date saved");
      router.refresh();
    } catch (err) {
      if (!(err instanceof Error && err.message === "save failed")) {
        toast.error("An unexpected error occurred");
      }
      throw err;
    }
  }

  const safeSave = async (field: EditableField, iso: string | null) => {
    try {
      await save(field, iso);
    } catch {
      /* toast already shown; keep editor open */
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Dates</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <DateRow label="Applied" field="appliedAt" value={props.appliedAt} nullable={false} onSave={safeSave} />
        <DateRow label="Screening sent" field="screeningSentAt" value={props.screeningSentAt} onSave={safeSave} />
        <DateRow label="Form filled" field="formFilledAt" value={props.formFilledAt} onSave={safeSave} />
        <DateRow label="Interview" field="interviewAt" value={props.interviewAt} withTime onSave={safeSave} />
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">Decided</span>
          <span title="Set automatically by the hiring decision">{display(props.decidedAt, false)}</span>
        </div>
      </CardContent>
    </Card>
  );
}
