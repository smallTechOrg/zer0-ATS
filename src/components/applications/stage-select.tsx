"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import StageBadge from "@/components/applications/stage-badge";
import { ALLOWED_TRANSITIONS, isTerminal } from "@/lib/pipeline/transitions";
import { STAGE_LABELS, type PipelineStage } from "@/types/prisma-json";

interface StageSelectProps {
  applicationId: string;
  currentStage: PipelineStage;
  interviewAt?: Date | string | null;
}

const INPUT_CLASS =
  "w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Format a Date/ISO string as the value of a `datetime-local` input (local time). */
export function toDatetimeLocal(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function StageSelect({ applicationId, currentStage, interviewAt }: StageSelectProps) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [selectedStage, setSelectedStage] = useState<PipelineStage | "">("");
  const [interviewLocal, setInterviewLocal] = useState(toDatetimeLocal(interviewAt));

  const allowed = ALLOWED_TRANSITIONS[currentStage] ?? [];
  const terminal = isTerminal(currentStage) || allowed.length === 0;
  const needsInterviewAt = selectedStage === "INTERVIEW_SCHEDULED";

  async function handleTransition() {
    if (!selectedStage) {
      toast.error("Please select a stage");
      return;
    }
    if (needsInterviewAt && !interviewLocal) {
      toast.error("Interview date and time are required");
      return;
    }
    setLoading(true);
    try {
      const body: Record<string, unknown> = { stage: selectedStage, note: note || undefined };
      if (needsInterviewAt) body.interviewAt = new Date(interviewLocal).toISOString();
      const res = await fetch(`/api/applications/${applicationId}/stage`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error?.message ?? "Transition failed");
        return;
      }
      const email = json.data?.email as { status?: string; error?: string } | null | undefined;
      const moved = `Moved to ${STAGE_LABELS[selectedStage]}`;
      if (email?.status === "SENT") {
        toast.success(`${moved} — Shortlist email sent`);
      } else if (email?.status === "FAILED") {
        toast.warning(`${moved} — Shortlist email failed${email.error ? `: ${email.error}` : ""}`);
      } else if (email?.status === "SKIPPED") {
        toast.success(`${moved} — Shortlist email skipped`);
      } else {
        toast.success(moved);
      }
      setNote("");
      setSelectedStage("");
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Stage</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2">
          <p className="text-xs text-muted-foreground">Current</p>
          <StageBadge stage={currentStage} />
        </div>

        <div className="space-y-1">
          <Label htmlFor="stage-select" className="text-xs">Move to</Label>
          <select
            id="stage-select"
            value={terminal ? "" : selectedStage}
            disabled={terminal}
            onChange={(e) => setSelectedStage(e.target.value as PipelineStage)}
            className={`${INPUT_CLASS} disabled:opacity-60`}
          >
            <option value="">{terminal ? "Final stage" : "Select new stage..."}</option>
            {!terminal &&
              allowed.map((s) => (
                <option key={s} value={s}>{STAGE_LABELS[s]}</option>
              ))}
          </select>
          {terminal && (
            <p className="text-xs text-muted-foreground">Final stage — no further transitions.</p>
          )}
        </div>

        {!terminal && (
          <>
            {needsInterviewAt && (
              <div className="space-y-1">
                <Label htmlFor="stage-interview-at" className="text-xs">
                  Interview date &amp; time <span className="text-destructive">*</span>
                </Label>
                <input
                  id="stage-interview-at"
                  type="datetime-local"
                  required
                  value={interviewLocal}
                  onChange={(e) => setInterviewLocal(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            )}
            {selectedStage === "SHORTLISTED" && (
              <p className="text-xs text-purple-700 bg-purple-50 border border-purple-200 rounded-md px-2 py-1">
                Shortlist email will be sent
              </p>
            )}
            <input
              type="text"
              placeholder="Note (optional)"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={INPUT_CLASS}
            />
            <Button
              size="sm"
              onClick={handleTransition}
              disabled={loading || !selectedStage || (needsInterviewAt && !interviewLocal)}
            >
              {loading ? "Moving..." : "Move"}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
