"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { Loader2, RefreshCw, CheckCircle2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";

interface RecentSyncRun {
  id: string;
  jobId: string;
  jobTitle: string;
  status: string;
  startedAt: string;
  pulled: number;
  pushed: number;
  conflicts: number;
  errors: number;
}

interface DriveSummaryCardProps {
  configured: boolean;
  connected: boolean;
  email: string | null;
  totalOpenJobs: number;
  jobsLinked: number;
  jobsSyncReady: number;
  recentRuns: RecentSyncRun[];
}

export function DriveSummaryCard({
  configured,
  connected,
  email,
  totalOpenJobs,
  jobsLinked,
  jobsSyncReady,
  recentRuns,
}: DriveSummaryCardProps) {
  const router = useRouter();
  const [syncing, setSyncing] = useState(false);

  async function handleSyncAll() {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: false }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
      const runs = json.data.runs as { jobId: string; pulledCreated: number; pulledUpdated: number; pushed: number; conflicts: number; errors: unknown[] }[];
      const skipped = json.data.skippedJobs as { title: string; reason: string }[];
      const totals = runs.reduce(
        (acc, r) => ({
          pulled: acc.pulled + r.pulledCreated + r.pulledUpdated,
          pushed: acc.pushed + r.pushed,
          conflicts: acc.conflicts + r.conflicts,
          errors: acc.errors + r.errors.length,
        }),
        { pulled: 0, pushed: 0, conflicts: 0, errors: 0 }
      );
      const parts = [
        `${runs.length} job${runs.length === 1 ? "" : "s"} synced`,
        totals.pulled ? `${totals.pulled} pulled` : null,
        totals.pushed ? `${totals.pushed} pushed` : null,
        totals.conflicts ? `${totals.conflicts} conflicts` : null,
      ].filter(Boolean);
      if (totals.errors > 0) {
        toast.error(`Sync all finished with ${totals.errors} error(s) — ${parts.join(", ")}`);
      } else {
        toast.success(parts.join(", "));
      }
      if (skipped.length > 0) {
        toast.warning(`Skipped ${skipped.length} job(s): ${skipped.map((s) => `${s.title} (${s.reason})`).join(", ")}`);
      }
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync all failed");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <div>
          <CardTitle className="text-base">Google Drive</CardTitle>
          <CardDescription>
            {!configured
              ? "Not configured on the server"
              : !connected
                ? "Not connected — connect in Settings"
                : `Connected as ${email}`}
          </CardDescription>
        </div>
        {connected && (
          <Button type="button" size="sm" onClick={handleSyncAll} disabled={syncing || jobsSyncReady === 0}>
            {syncing ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                Sync all
              </>
            )}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {!connected ? (
          <Link href="/settings" className="text-sm text-primary hover:underline">
            Go to Settings →
          </Link>
        ) : (
          <>
            <div className="flex flex-wrap gap-6 text-sm">
              <div>
                <div className="text-2xl font-bold">
                  {jobsLinked}/{totalOpenJobs}
                </div>
                <div className="text-xs text-muted-foreground">Open jobs linked to Drive</div>
              </div>
              <div>
                <div className="text-2xl font-bold">{jobsSyncReady}</div>
                <div className="text-xs text-muted-foreground">Sync-ready</div>
              </div>
            </div>

            {recentRuns.length > 0 && (
              <div className="space-y-1.5 border-t pt-3">
                <p className="text-xs font-medium text-muted-foreground">Recent sync runs</p>
                <ul className="space-y-1">
                  {recentRuns.map((r) => (
                    <li key={r.id} className="flex items-center justify-between text-sm">
                      <Link href={`/jobs/${r.jobId}`} className="hover:underline">
                        {r.jobTitle}
                      </Link>
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        {r.errors > 0 ? (
                          <AlertTriangle className="h-3.5 w-3.5 text-destructive" aria-hidden />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 text-green-600" aria-hidden />
                        )}
                        {r.pulled} pulled · {r.pushed} pushed
                        {r.conflicts > 0 ? ` · ${r.conflicts} conflicts` : ""}
                        <span>{new Date(r.startedAt).toLocaleString()}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
