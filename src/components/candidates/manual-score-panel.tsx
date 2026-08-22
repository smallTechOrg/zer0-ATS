"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface ManualScorePanelProps {
  applicationId: string;
  initialScore?: number | null;
  initialNotes?: string | null;
}

export function ManualScorePanel({
  applicationId,
  initialScore,
  initialNotes,
}: ManualScorePanelProps) {
  const [score, setScore] = useState(initialScore?.toString() ?? "");
  const [notes, setNotes] = useState(initialNotes ?? "");
  const [saving, setSaving] = useState(false);

  async function save() {
    const numScore = score ? parseInt(score, 10) : null;
    if (score && (isNaN(numScore!) || numScore! < 1 || numScore! > 10)) {
      toast.error("Score must be between 1 and 10");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/applications/${applicationId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          manualScore: numScore,
          manualNotes: notes || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error?.message ?? "Failed to save");
        return;
      }
      toast.success("Saved");
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Manual Review</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="manual-score">Score (1–10)</Label>
          <Input
            id="manual-score"
            type="number"
            min={1}
            max={10}
            value={score}
            onChange={(e) => setScore(e.target.value)}
            onBlur={save}
            placeholder="Rate 1–10"
            className="w-24"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="manual-notes">Notes</Label>
          <Textarea
            id="manual-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={save}
            placeholder="Add internal notes..."
            rows={3}
          />
        </div>
        <Button size="sm" onClick={save} disabled={saving}>
          {saving ? "Saving..." : "Save"}
        </Button>
      </CardContent>
    </Card>
  );
}
