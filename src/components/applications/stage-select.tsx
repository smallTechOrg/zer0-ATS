"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const PIPELINE_STAGES = [
  "APPLIED",
  "SCREENING",
  "SHORTLISTED",
  "INTERVIEW_SCHEDULED",
  "HIRED",
  "REJECTED",
] as const;

type PipelineStage = (typeof PIPELINE_STAGES)[number];

const ALLOWED_TRANSITIONS: Record<PipelineStage, PipelineStage[]> = {
  APPLIED: ["SCREENING", "SHORTLISTED", "REJECTED"],
  SCREENING: ["SHORTLISTED", "REJECTED"],
  SHORTLISTED: ["INTERVIEW_SCHEDULED", "REJECTED"],
  INTERVIEW_SCHEDULED: ["HIRED", "REJECTED"],
  HIRED: [],
  REJECTED: [],
};

interface StageSelectProps {
  applicationId: string;
  currentStage: PipelineStage;
}

export function StageSelect({ applicationId, currentStage }: StageSelectProps) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [selectedStage, setSelectedStage] = useState<PipelineStage | "">("");

  const allowed = ALLOWED_TRANSITIONS[currentStage] ?? [];

  if (allowed.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Stage</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm font-medium">{currentStage.replace(/_/g, " ")}</p>
          <p className="text-xs text-muted-foreground mt-1">Terminal stage — no further transitions.</p>
        </CardContent>
      </Card>
    );
  }

  async function handleTransition() {
    if (!selectedStage) {
      toast.error("Please select a stage");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/applications/${applicationId}/stage`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: selectedStage, note: note || undefined }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error?.message ?? "Transition failed");
        return;
      }
      toast.success(`Moved to ${selectedStage.replace(/_/g, " ")}`);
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
        <CardTitle className="text-base">Move Stage</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div>
          <p className="text-xs text-muted-foreground mb-1">Current</p>
          <p className="text-sm font-medium">{currentStage.replace(/_/g, " ")}</p>
        </div>
        <select
          value={selectedStage}
          onChange={(e) => setSelectedStage(e.target.value as PipelineStage)}
          className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
        >
          <option value="">Select new stage...</option>
          {allowed.map((s) => (
            <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
          ))}
        </select>
        <input
          type="text"
          placeholder="Note (optional)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <Button size="sm" onClick={handleTransition} disabled={loading || !selectedStage}>
          {loading ? "Moving..." : "Move"}
        </Button>
      </CardContent>
    </Card>
  );
}
