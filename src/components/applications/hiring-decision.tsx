"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DecisionBadge } from "@/components/applications/stage-badge";
import { HIRING_DECISIONS, type HiringDecision as HiringDecisionValue } from "@/types/prisma-json";

interface HiringDecisionProps {
  applicationId: string;
  decision: HiringDecisionValue;
  notes: string | null;
  decidedAt: Date | string | null;
}

const DECISION_LABELS: Record<HiringDecisionValue, string> = {
  PENDING: "Pending",
  HIRE: "Hire",
  REJECT: "Reject",
  HOLD: "Hold",
};

export function HiringDecision({ applicationId, decision, notes, decidedAt }: HiringDecisionProps) {
  const router = useRouter();
  const [value, setValue] = useState<HiringDecisionValue>(decision);
  const [text, setText] = useState(notes ?? "");
  const [applyStage, setApplyStage] = useState(true);
  const [saving, setSaving] = useState(false);

  const showApplyStage = value === "HIRE" || value === "REJECT";

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(`/api/applications/${applicationId}/decision`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hiringDecision: value,
          hiringDecisionNotes: text.trim() === "" ? null : text,
          applyStage: showApplyStage ? applyStage : false,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error?.message ?? "Failed to save decision");
        return;
      }
      const data = json.data as { stageChanged?: boolean; stageError?: string | null } | undefined;
      if (data?.stageError) {
        toast.warning(`Decision saved, but the stage was not changed: ${data.stageError}`);
      } else if (data?.stageChanged) {
        toast.success(`Decision saved — stage set to ${DECISION_LABELS[value] === "Hire" ? "Hired" : "Rejected"}`);
      } else {
        toast.success("Decision saved");
      }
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
        <CardTitle className="text-base flex items-center justify-between">
          <span>Hiring decision</span>
          <DecisionBadge decision={decision} />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="sr-only">Decision</legend>
          {HIRING_DECISIONS.map((d) => (
            <label
              key={d}
              className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm cursor-pointer ${
                value === d ? "border-primary bg-primary/5" : "border-input hover:bg-muted/50"
              }`}
            >
              <input
                type="radio"
                name="hiring-decision"
                value={d}
                checked={value === d}
                onChange={() => setValue(d)}
                className="accent-primary"
              />
              {DECISION_LABELS[d]}
            </label>
          ))}
        </fieldset>

        <div className="space-y-1">
          <Label htmlFor="decision-notes" className="text-xs">Notes</Label>
          <Textarea
            id="decision-notes"
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Panel summary, reasons..."
          />
        </div>

        {showApplyStage && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={applyStage}
              onChange={(e) => setApplyStage(e.target.checked)}
              className="accent-primary"
            />
            Also move stage to {value === "HIRE" ? "Hired" : "Rejected"}
          </label>
        )}

        <div className="flex items-center justify-between">
          <Button size="sm" onClick={save} disabled={saving}>
            {saving ? "Saving..." : "Save decision"}
          </Button>
          <span className="text-xs text-muted-foreground">
            {decidedAt ? `Decided ${new Date(decidedAt).toLocaleDateString()}` : "Not decided yet"}
          </span>
        </div>
      </CardContent>
      <CardFooter>
        <p className="text-xs text-muted-foreground">
          Decisions are communicated within 24h — use Send rejection / mark Hired.
        </p>
      </CardFooter>
    </Card>
  );
}
