"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MessageSquare } from "lucide-react";
import type { FormAnswer, FormResponseSource, PipelineStage } from "@/types/prisma-json";

interface FormResponsesProps {
  applicationId: string;
  jobId: string;
  stage: PipelineStage;
  formResponse: {
    submittedAt: Date | string;
    source: FormResponseSource | string;
    answers: FormAnswer[];
  } | null;
}

export function FormResponses({ applicationId, jobId, stage, formResponse }: FormResponsesProps) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);

  async function syncNow() {
    setSyncing(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: false }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error?.message ?? "Sync failed");
        return;
      }
      toast.success("Sync complete");
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setSyncing(false);
    }
  }

  async function sendReminder() {
    setSending(true);
    try {
      const res = await fetch(`/api/applications/${applicationId}/emails`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "FORM_REMINDER" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error?.message ?? "Failed to send reminder");
        return;
      }
      if (json.data?.ok === false) {
        toast.error(json.data.error ?? "Reminder failed to send");
      } else {
        toast.success("Form reminder sent");
      }
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setSending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <MessageSquare className="h-4 w-4" />
          Screening form answers
        </CardTitle>
        {formResponse && (
          <p className="text-xs text-muted-foreground">
            Submitted {new Date(formResponse.submittedAt).toLocaleString()} · via{" "}
            {formResponse.source === "IMPORT" ? "imported" : "Google Form"}
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {!formResponse ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">No form response yet.</p>
            <div className="flex flex-wrap items-center gap-3">
              {stage === "SCREENING_SENT" && (
                <Button size="sm" variant="outline" onClick={sendReminder} disabled={sending}>
                  {sending ? "Sending..." : "Send reminder"}
                </Button>
              )}
              <button
                type="button"
                onClick={syncNow}
                disabled={syncing}
                className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-60"
              >
                {syncing ? "Syncing…" : "Sync form responses now"}
              </button>
            </div>
          </div>
        ) : formResponse.answers.length === 0 ? (
          <p className="text-sm text-muted-foreground">No answers recorded.</p>
        ) : (
          <div className="divide-y">
            {formResponse.answers.map((a, i) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-3 gap-1 sm:gap-4 py-3">
                <p className="text-sm font-medium text-muted-foreground sm:col-span-1">{a.question}</p>
                <p className="text-sm whitespace-pre-wrap sm:col-span-2">
                  {a.answer ? a.answer : <span className="text-muted-foreground italic">No answer</span>}
                </p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
