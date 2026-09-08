"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertTriangle, ChevronDown, ChevronRight, ExternalLink } from "lucide-react";

interface ProcessCardProps {
  jobId: string;
  screeningFormUrl: string | null;
  calendlyUrl: string | null;
  assignmentText: string | null;
  /** OrgSettings.calendlyUrl — shown as the fallback when the job has none. */
  orgCalendlyUrl: string | null;
}

export function ProcessCard({
  jobId,
  screeningFormUrl,
  calendlyUrl,
  assignmentText,
  orgCalendlyUrl,
}: ProcessCardProps) {
  const router = useRouter();
  const [formUrl, setFormUrl] = useState(screeningFormUrl ?? "");
  const [calendly, setCalendly] = useState(calendlyUrl ?? "");
  const [assignment, setAssignment] = useState(assignmentText ?? "");
  const [assignmentOpen, setAssignmentOpen] = useState(Boolean(assignmentText));
  const [saving, setSaving] = useState(false);

  const dirty =
    formUrl !== (screeningFormUrl ?? "") ||
    calendly !== (calendlyUrl ?? "") ||
    assignment !== (assignmentText ?? "");

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          screeningFormUrl: formUrl.trim() || null,
          calendlyUrl: calendly.trim() || null,
          assignmentText: assignment.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.error?.message ?? "Failed to save process settings");
        return;
      }
      toast.success("Process settings saved");
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Process</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSave} className="space-y-4">
          {!formUrl.trim() && (
            <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>Screening emails cannot be sent until a form URL is set.</span>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="screeningFormUrl">Screening form URL</Label>
              {screeningFormUrl && (
                <a
                  href={screeningFormUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  Open <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            <Input
              id="screeningFormUrl"
              type="url"
              value={formUrl}
              onChange={(e) => setFormUrl(e.target.value)}
              placeholder="https://forms.gle/..."
            />
            <p className="text-xs text-muted-foreground">
              Sent as <code>{"{{form_link}}"}</code> in screening emails.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="calendlyUrl">Calendly URL</Label>
            <Input
              id="calendlyUrl"
              type="url"
              value={calendly}
              onChange={(e) => setCalendly(e.target.value)}
              placeholder="https://calendly.com/..."
            />
            {!calendly.trim() && (
              <p className="text-xs text-muted-foreground break-all">
                {orgCalendlyUrl ? (
                  <>using org default: {orgCalendlyUrl}</>
                ) : (
                  <>No org default set — shortlist emails need a Calendly URL.</>
                )}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => setAssignmentOpen((v) => !v)}
              className="flex items-center gap-1 text-sm font-medium"
              aria-expanded={assignmentOpen}
            >
              {assignmentOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              Assignment text
              {!assignmentOpen && assignment.trim() && (
                <span className="ml-1 text-xs font-normal text-muted-foreground">(set)</span>
              )}
            </button>
            {assignmentOpen && (
              <Textarea
                id="assignmentText"
                value={assignment}
                onChange={(e) => setAssignment(e.target.value)}
                placeholder="Paste the live MVP assignment paragraph"
                rows={6}
              />
            )}
          </div>

          <Button type="submit" size="sm" disabled={saving || !dirty}>
            {saving ? "Saving..." : "Save"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

export default ProcessCard;
