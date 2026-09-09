"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";

interface SyncConflict {
  id: string;
  field: string;
  atsValue: string;
  sheetValue: string;
  resolvedAt: string;
}

export function SyncConflictsCard({ jobId, applicationId }: { jobId: string; applicationId: string }) {
  const [conflicts, setConflicts] = useState<SyncConflict[] | null>(null);

  useEffect(() => {
    fetch(`/api/jobs/${jobId}/sync-conflicts?applicationId=${applicationId}`)
      .then(async (res) => {
        const body = await res.json();
        if (res.ok) setConflicts(body.data.items);
      })
      .catch(() => setConflicts([]));
  }, [jobId, applicationId]);

  if (!conflicts || conflicts.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden />
          Recent sync conflicts
        </CardTitle>
        <CardDescription>The sheet value won on each of these — Drive is the source of truth.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {conflicts.map((c) => (
          <div key={c.id} className="rounded-md border px-3 py-2 text-sm">
            <div className="font-medium">{c.field}</div>
            <div className="text-xs text-muted-foreground">
              ATS had &ldquo;{c.atsValue}&rdquo;, sheet had &ldquo;{c.sheetValue}&rdquo; — {new Date(c.resolvedAt).toLocaleString()}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export default SyncConflictsCard;
