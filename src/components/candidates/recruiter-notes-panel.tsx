"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface RecruiterNotesPanelProps {
  applicationId: string;
  initialNotes?: string | null;
}

/** Per-application working notes; auto-saves `manualNotes` 500 ms after the last keystroke. */
export function RecruiterNotesPanel({ applicationId, initialNotes }: RecruiterNotesPanelProps) {
  const [notes, setNotes] = useState(initialNotes ?? "");
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const lastSaved = useRef(initialNotes ?? "");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (notes === lastSaved.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setStatus("saving");
      try {
        const res = await fetch(`/api/applications/${applicationId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ manualNotes: notes.trim() === "" ? null : notes }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setStatus("error");
          toast.error(json.error?.message ?? "Failed to save notes");
          return;
        }
        lastSaved.current = notes;
        setStatus("saved");
      } catch {
        setStatus("error");
        toast.error("Failed to save notes");
      }
    }, 500);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [notes, applicationId]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Notes (this application)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <Label htmlFor="recruiter-notes" className="sr-only">
          Notes (this application)
        </Label>
        <Textarea
          id="recruiter-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Internal notes about this application..."
          rows={4}
        />
        <p className="text-xs text-muted-foreground h-4">
          {status === "saving" && "Saving..."}
          {status === "saved" && "Saved"}
          {status === "error" && <span className="text-destructive">Not saved</span>}
        </p>
      </CardContent>
    </Card>
  );
}
