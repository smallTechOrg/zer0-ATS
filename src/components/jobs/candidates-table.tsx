"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import StageBadge, { PriorityBadge, ScoreBadge } from "@/components/applications/stage-badge";
import { PIPELINE_STAGES, STAGE_LABELS, type PipelineStage } from "@/types/prisma-json";
import { Check, ChevronDown, ChevronRight, Mail, Search } from "lucide-react";
import { cn } from "@/lib/utils";

export interface CandidateRow {
  id: string;
  candidateId: string;
  firstName: string;
  lastName: string;
  email: string;
  stage: string;
  scoreTotal: number | null;
  avgRating: number | null;
  feedbackCount: number;
  hasFormResponse: boolean;
  appliedAt: string; // ISO
  priority: string | null;
}

interface CandidatesTableProps {
  jobId: string;
  rows: CandidateRow[];
  /** Whether the job has a screening form URL; bulk sends are blocked without it. */
  hasFormUrl: boolean;
}

type BulkType = "SCREENING" | "FORM_REMINDER";

interface BulkResult {
  requested: number;
  sent: number;
  failed: { applicationId: string; candidateName: string; error: string }[];
  skipped: { applicationId: string; candidateName: string; reason: string }[];
}

const BULK_LABELS: Record<BulkType, string> = {
  SCREENING: "screening email",
  FORM_REMINDER: "form reminder",
};

export function CandidatesTable({ jobId, rows, hasFormUrl }: CandidatesTableProps) {
  const router = useRouter();
  const [stageFilter, setStageFilter] = useState<PipelineStage | "ALL">("ALL");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [includeResends, setIncludeResends] = useState(false);
  const [confirm, setConfirm] = useState<BulkType | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ type: BulkType; data: BulkResult } | null>(null);
  const [resultOpen, setResultOpen] = useState(false);

  const stageCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of rows) counts[r.stage] = (counts[r.stage] ?? 0) + 1;
    return counts;
  }, [rows]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (stageFilter !== "ALL" && r.stage !== stageFilter) return false;
      if (!q) return true;
      return (
        `${r.firstName} ${r.lastName}`.toLowerCase().includes(q) || r.email.toLowerCase().includes(q)
      );
    });
  }, [rows, stageFilter, search]);

  const selectedRows = useMemo(() => rows.filter((r) => selected.has(r.id)), [rows, selected]);
  const allVisibleSelected = visible.length > 0 && visible.every((r) => selected.has(r.id));

  const allNew = selectedRows.length > 0 && selectedRows.every((r) => r.stage === "NEW");
  const allNewOrSent =
    selectedRows.length > 0 && selectedRows.every((r) => r.stage === "NEW" || r.stage === "SCREENING_SENT");
  const allSent = selectedRows.length > 0 && selectedRows.every((r) => r.stage === "SCREENING_SENT");

  const canScreening = allNew || (includeResends && allNewOrSent);
  const canReminder = allSent;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) visible.forEach((r) => next.delete(r.id));
      else visible.forEach((r) => next.add(r.id));
      return next;
    });
  }

  function selectAllNew() {
    setSelected(new Set(rows.filter((r) => r.stage === "NEW").map((r) => r.id)));
  }

  async function runBulk(type: BulkType) {
    setPending(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}/emails/bulk`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, applicationIds: selectedRows.map((r) => r.id) }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.error?.message ?? `Failed to send ${BULK_LABELS[type]}s`);
        return;
      }
      const data = json.data as BulkResult;
      const summary = `Sent ${data.sent}, failed ${data.failed.length}, skipped ${data.skipped.length}`;
      if (data.failed.length === 0 && data.skipped.length === 0) toast.success(summary);
      else toast.warning(summary);
      setResult({ type, data });
      setResultOpen(data.failed.length > 0 || data.skipped.length > 0);
      setConfirm(null);
      setSelected(new Set());
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setPending(false);
    }
  }

  const formUrlTitle = hasFormUrl ? undefined : "Set a screening form URL in the Process card first";

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <CardTitle>Candidates</CardTitle>
          <div className="relative w-64">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or email"
              className="pl-8 h-9"
            />
          </div>
        </div>

        {/* Stage filter chips */}
        <div className="flex flex-wrap gap-1.5">
          <FilterChip active={stageFilter === "ALL"} onClick={() => setStageFilter("ALL")}>
            All ({rows.length})
          </FilterChip>
          {PIPELINE_STAGES.map((s) => (
            <FilterChip key={s} active={stageFilter === s} onClick={() => setStageFilter(s)}>
              {STAGE_LABELS[s]} ({stageCounts[s] ?? 0})
            </FilterChip>
          ))}
        </div>

        <div className="flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={selectAllNew}
            className="text-primary hover:underline disabled:text-muted-foreground disabled:no-underline"
            disabled={(stageCounts.NEW ?? 0) === 0}
          >
            Select all New ({stageCounts.NEW ?? 0})
          </button>
          {selected.size > 0 && (
            <button type="button" onClick={() => setSelected(new Set())} className="text-muted-foreground hover:underline">
              Clear selection
            </button>
          )}
        </div>

        {/* Bulk action bar */}
        {selected.size > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/40 p-3">
            <span className="text-sm font-medium">{selected.size} selected</span>
            <Button
              size="sm"
              disabled={!canScreening || pending || !hasFormUrl}
              onClick={() => setConfirm("SCREENING")}
              title={formUrlTitle ?? (canScreening ? undefined : "All selected candidates must be New (or tick Include re-sends)")}
            >
              <Mail className="h-4 w-4 mr-2" />
              Send screening email ({selected.size})
            </Button>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={includeResends}
                onChange={(e) => setIncludeResends(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-input accent-primary"
              />
              Include re-sends (Screening Sent)
            </label>
            <Button
              size="sm"
              variant="outline"
              disabled={!canReminder || pending || !hasFormUrl}
              onClick={() => setConfirm("FORM_REMINDER")}
              title={formUrlTitle ?? (canReminder ? undefined : "All selected candidates must be Screening Sent")}
            >
              <Mail className="h-4 w-4 mr-2" />
              Send form reminder ({selected.size})
            </Button>
          </div>
        )}

        {/* Result panel */}
        {result && (
          <div className="rounded-md border text-xs">
            <button
              type="button"
              className="flex w-full items-center gap-1 px-3 py-2 text-left font-medium"
              onClick={() => setResultOpen((v) => !v)}
            >
              {resultOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              Last bulk {BULK_LABELS[result.type]}: sent {result.data.sent} of {result.data.requested}
              {result.data.failed.length > 0 && ` · ${result.data.failed.length} failed`}
              {result.data.skipped.length > 0 && ` · ${result.data.skipped.length} skipped`}
            </button>
            {resultOpen && (
              <div className="border-t px-3 py-2 space-y-2">
                {result.data.failed.length === 0 && result.data.skipped.length === 0 ? (
                  <p className="text-muted-foreground">All emails sent.</p>
                ) : (
                  <>
                    {result.data.failed.length > 0 && (
                      <div>
                        <p className="font-medium text-red-700">Failed</p>
                        <ul className="list-disc pl-4">
                          {result.data.failed.map((f) => (
                            <li key={f.applicationId}>
                              {f.candidateName} — {f.error}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {result.data.skipped.length > 0 && (
                      <div>
                        <p className="font-medium text-amber-700">Skipped</p>
                        <ul className="list-disc pl-4">
                          {result.data.skipped.map((s) => (
                            <li key={s.applicationId}>
                              {s.candidateName} — {s.reason.replace(/_/g, " ").toLowerCase()}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </CardHeader>

      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <input
                  type="checkbox"
                  aria-label="Select all visible"
                  checked={allVisibleSelected}
                  onChange={toggleAllVisible}
                  disabled={visible.length === 0}
                  className="h-4 w-4 rounded border-input accent-primary"
                />
              </TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Stage</TableHead>
              <TableHead>AI Score</TableHead>
              <TableHead>Avg rating</TableHead>
              <TableHead>Form</TableHead>
              <TableHead>Applied</TableHead>
              <TableHead>Priority</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} className="text-center py-8 text-muted-foreground">
                  No candidates yet.{" "}
                  <Link href={`/candidates?jobId=${jobId}`} className="underline">
                    Add the first candidate.
                  </Link>
                </TableCell>
              </TableRow>
            ) : visible.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} className="text-center py-8 text-muted-foreground">
                  No candidates match the current filter.
                </TableCell>
              </TableRow>
            ) : (
              visible.map((r) => (
                <TableRow key={r.id} data-state={selected.has(r.id) ? "selected" : undefined}>
                  <TableCell>
                    <input
                      type="checkbox"
                      aria-label={`Select ${r.firstName} ${r.lastName}`}
                      checked={selected.has(r.id)}
                      onChange={() => toggle(r.id)}
                      className="h-4 w-4 rounded border-input accent-primary"
                    />
                  </TableCell>
                  <TableCell className="font-medium">
                    <Link href={`/candidates/${r.candidateId}`} className="hover:underline">
                      {r.firstName} {r.lastName}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-sm">{r.email}</TableCell>
                  <TableCell>
                    <StageBadge stage={r.stage} />
                  </TableCell>
                  <TableCell>
                    {r.scoreTotal != null ? (
                      <ScoreBadge total={r.scoreTotal} />
                    ) : (
                      <span className="text-muted-foreground text-sm">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">
                    {r.avgRating != null ? (
                      <span title={`${r.feedbackCount} feedback${r.feedbackCount === 1 ? "" : "s"}`}>
                        {r.avgRating.toFixed(1)} / 4
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {r.hasFormResponse ? (
                      <Check className="h-4 w-4 text-green-600" aria-label="Form filled" />
                    ) : (
                      <span className="text-muted-foreground text-sm">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground text-sm">
                    {new Date(r.appliedAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell>
                    <PriorityBadge priority={r.priority} />
                  </TableCell>
                  <TableCell>
                    <Link href={`/applications/${r.id}`}>
                      <Button variant="ghost" size="sm">
                        View
                      </Button>
                    </Link>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>

      {/* Confirm dialog */}
      <Dialog open={confirm !== null} onOpenChange={(open) => !open && !pending && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Send {confirm ? BULK_LABELS[confirm] : ""} to {selectedRows.length} candidate
              {selectedRows.length === 1 ? "" : "s"}?
            </DialogTitle>
            <DialogDescription>
              {confirm === "SCREENING"
                ? "Uses the Screening email template. Candidates in New move to Screening Sent."
                : "Uses the Screening form reminder template. Stages are unchanged."}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-60 overflow-auto rounded-md border text-sm">
            <ul className="divide-y">
              {selectedRows.map((r) => (
                <li key={r.id} className="flex items-center justify-between px-3 py-1.5">
                  <span>
                    {r.firstName} {r.lastName}{" "}
                    <span className="text-muted-foreground">&lt;{r.email}&gt;</span>
                  </span>
                  <StageBadge stage={r.stage} />
                </li>
              ))}
            </ul>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={() => confirm && runBulk(confirm)} disabled={pending}>
              {pending ? "Sending..." : `Send ${selectedRows.length}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
        active ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

export default CandidatesTable;
