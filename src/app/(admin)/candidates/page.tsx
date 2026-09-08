import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import StageBadge, { PriorityBadge } from "@/components/applications/stage-badge";
import { AddCandidatePanel } from "./add-candidate-panel";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  PIPELINE_STAGES,
  STAGE_LABELS,
  PRIORITIES,
  type PipelineStage,
  type Priority,
} from "@/types/prisma-json";

export const dynamic = "force-dynamic";

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function isStage(value: string): value is PipelineStage {
  return (PIPELINE_STAGES as readonly string[]).includes(value);
}

function isPriority(value: string): value is Priority {
  return (PRIORITIES as readonly string[]).includes(value);
}

/**
 * Furthest-along stage in PIPELINE_STAGES order. REJECTED is ignored unless
 * every application is rejected; null when there are no applications.
 */
function highestStage(stages: string[]): PipelineStage | null {
  if (stages.length === 0) return null;
  const active = stages.filter((s) => s !== "REJECTED");
  if (active.length === 0) return "REJECTED";
  let best = -1;
  for (const s of active) {
    const idx = (PIPELINE_STAGES as readonly string[]).indexOf(s);
    if (idx > best) best = idx;
  }
  return best >= 0 ? PIPELINE_STAGES[best] : null;
}

function formatDate(date: Date | null | undefined): string {
  if (!date) return "—";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export default async function CandidatesPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const jobId = first(params.jobId);
  const stageParam = first(params.stage);
  const priorityParam = first(params.priority);
  const search = first(params.search).trim();

  const stage = isStage(stageParam) ? stageParam : "";
  const priority = isPriority(priorityParam) ? priorityParam : "";

  // ── Filters (spec/api.md → GET /api/candidates) ────────────────────────────
  const where: Prisma.CandidateWhereInput = {};
  const applicationFilter: Prisma.ApplicationWhereInput = {};
  if (jobId) applicationFilter.jobId = jobId;
  if (stage) applicationFilter.stage = stage;
  if (jobId || stage) where.applications = { some: applicationFilter };
  if (priority) where.priority = priority;
  if (search) {
    where.OR = [
      { firstName: { contains: search } },
      { lastName: { contains: search } },
      { email: { contains: search.toLowerCase() } },
    ];
  }

  const [jobs, openJobs, candidates] = await Promise.all([
    prisma.job.findMany({ select: { id: true, title: true }, orderBy: { title: "asc" } }),
    prisma.job.findMany({
      where: { status: "OPEN" },
      select: { id: true, title: true },
      orderBy: { title: "asc" },
    }),
    prisma.candidate.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        applications: {
          select: {
            id: true,
            stage: true,
            job: { select: { title: true } },
            score: { select: { total: true } },
          },
        },
      },
    }),
  ]);

  const hasFilters = Boolean(jobId || stage || priority || search);

  const rows = candidates.map((c) => {
    const scores = c.applications
      .map((a) => a.score?.total)
      .filter((s): s is number => typeof s === "number");
    return {
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      email: c.email,
      jobCount: c.applications.length,
      jobTitles: c.applications.map((a) => a.job.title).join(", "),
      stage: highestStage(c.applications.map((a) => a.stage)),
      bestScore: scores.length > 0 ? Math.round(Math.max(...scores)) : null,
      priority: c.priority,
      nextFollowUpDate: c.nextFollowUpDate,
      createdAt: c.createdAt,
    };
  });

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold">Candidates</h1>
          <p className="text-muted-foreground text-sm mt-1">
            {candidates.length} candidate{candidates.length === 1 ? "" : "s"}
            {hasFilters ? " matching filters" : ""}
          </p>
        </div>
        <AddCandidatePanel
          jobs={openJobs}
          defaultJobId={jobId || undefined}
          initialOpen={Boolean(jobId) && !stage && !priority && !search}
        />
      </div>

      {/* Filters — plain GET form, state lives in the URL */}
      <form method="GET" className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="filter-job" className="text-xs font-medium text-muted-foreground">
            Job
          </label>
          <select
            id="filter-job"
            name="jobId"
            defaultValue={jobId}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">All jobs</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="filter-stage" className="text-xs font-medium text-muted-foreground">
            Stage
          </label>
          <select
            id="filter-stage"
            name="stage"
            defaultValue={stage}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">All stages</option>
            {PIPELINE_STAGES.map((s) => (
              <option key={s} value={s}>
                {STAGE_LABELS[s]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="filter-priority" className="text-xs font-medium text-muted-foreground">
            Priority
          </label>
          <select
            id="filter-priority"
            name="priority"
            defaultValue={priority}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">All priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p.charAt(0) + p.slice(1).toLowerCase()}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="filter-search" className="text-xs font-medium text-muted-foreground">
            Search
          </label>
          <input
            id="filter-search"
            type="search"
            name="search"
            defaultValue={search}
            placeholder="Name or email"
            className="h-9 w-56 rounded-md border border-input bg-background px-3 text-sm"
          />
        </div>

        <Button type="submit" size="sm">
          Apply
        </Button>
        {hasFilters && (
          <Button asChild variant="ghost" size="sm">
            <Link href="/candidates">Clear</Link>
          </Button>
        )}
      </form>

      {rows.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="text-muted-foreground">
              {hasFilters
                ? "No candidates match these filters."
                : "No candidates yet. Use “Add Candidate” or “Import CSV” to get started."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead className="text-center">Jobs</TableHead>
                <TableHead>Highest stage</TableHead>
                <TableHead className="text-right">Best AI score</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Next follow-up</TableHead>
                <TableHead>Date added</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">
                    <Link href={`/candidates/${r.id}`} className="hover:underline">
                      {r.name || "—"}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{r.email}</TableCell>
                  <TableCell className="text-center" title={r.jobTitles || undefined}>
                    {r.jobCount}
                  </TableCell>
                  <TableCell>
                    {r.stage ? (
                      <StageBadge stage={r.stage} />
                    ) : (
                      <span className="text-muted-foreground">{"—"}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.bestScore ?? <span className="text-muted-foreground">{"—"}</span>}
                  </TableCell>
                  <TableCell>
                    {r.priority ? (
                      <PriorityBadge priority={r.priority} />
                    ) : (
                      <span className="text-muted-foreground">{"—"}</span>
                    )}
                  </TableCell>
                  <TableCell>{formatDate(r.nextFollowUpDate)}</TableCell>
                  <TableCell className="text-muted-foreground">{formatDate(r.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
