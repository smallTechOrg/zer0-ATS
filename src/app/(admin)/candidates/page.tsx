import Link from "next/link";
import { ArrowUp, ArrowDown, ArrowUpDown } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { cn } from "@/lib/utils";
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

// ── Sorting ────────────────────────────────────────────────────────────────────

type SortKey =
  | "name"
  | "stage"
  | "score"
  | "priority"
  | "experience"
  | "followUp"
  | "applied";
type SortDir = "asc" | "desc";

const SORT_KEYS: readonly SortKey[] = [
  "name",
  "stage",
  "score",
  "priority",
  "experience",
  "followUp",
  "applied",
];

function isSortKey(value: string): value is SortKey {
  return (SORT_KEYS as readonly string[]).includes(value);
}

/** Default direction when a column is first clicked (numeric-ish columns default desc). */
const DEFAULT_DIR: Record<SortKey, SortDir> = {
  name: "asc",
  stage: "desc",
  score: "desc",
  priority: "desc",
  experience: "desc",
  followUp: "asc",
  applied: "desc",
};

const PRIORITY_RANK: Record<string, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };

function cmp(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a - b;
}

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
  const sortParam = first(params.sort);
  const sort: SortKey = isSortKey(sortParam) ? sortParam : "applied";
  const dirParam = first(params.dir);
  const dir: SortDir = dirParam === "asc" || dirParam === "desc" ? dirParam : DEFAULT_DIR[sort];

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
      include: {
        profile: {
          select: { currentTitle: true, currentEmployer: true, totalExperienceYears: true },
        },
        applications: {
          select: {
            id: true,
            stage: true,
            appliedAt: true,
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
    const earliestApplied = c.applications.reduce<Date | null>(
      (min, a) => (min === null || a.appliedAt < min ? a.appliedAt : min),
      null
    );
    return {
      id: c.id,
      name: `${c.firstName} ${c.lastName}`.trim(),
      email: c.email,
      phone: c.phone,
      location: c.location,
      currentTitle: c.profile?.currentTitle ?? null,
      currentEmployer: c.profile?.currentEmployer ?? null,
      experienceYears: c.profile?.totalExperienceYears ?? null,
      jobCount: c.applications.length,
      jobTitles: c.applications.map((a) => a.job.title).join(", "),
      stage: highestStage(c.applications.map((a) => a.stage)),
      bestScore: scores.length > 0 ? Math.round(Math.max(...scores)) : null,
      priority: c.priority,
      nextFollowUpDate: c.nextFollowUpDate,
      createdAt: c.createdAt,
      appliedAt: earliestApplied,
    };
  });

  const stageRank = (s: PipelineStage | null) => (s ? PIPELINE_STAGES.indexOf(s) : -1);
  const sorters: Record<SortKey, (a: (typeof rows)[number], b: (typeof rows)[number]) => number> = {
    name: (a, b) => a.name.localeCompare(b.name),
    stage: (a, b) => cmp(stageRank(a.stage), stageRank(b.stage)),
    score: (a, b) => cmp(a.bestScore, b.bestScore),
    priority: (a, b) => cmp(PRIORITY_RANK[a.priority ?? ""] ?? null, PRIORITY_RANK[b.priority ?? ""] ?? null),
    experience: (a, b) => cmp(a.experienceYears, b.experienceYears),
    followUp: (a, b) => cmp(a.nextFollowUpDate?.getTime() ?? null, b.nextFollowUpDate?.getTime() ?? null),
    applied: (a, b) => cmp(a.appliedAt?.getTime() ?? a.createdAt.getTime(), b.appliedAt?.getTime() ?? b.createdAt.getTime()),
  };
  rows.sort((a, b) => (dir === "asc" ? sorters[sort](a, b) : -sorters[sort](a, b)));

  function sortLink(key: SortKey): string {
    const next = new URLSearchParams();
    if (jobId) next.set("jobId", jobId);
    if (stage) next.set("stage", stage);
    if (priority) next.set("priority", priority);
    if (search) next.set("search", search);
    next.set("sort", key);
    next.set("dir", sort === key && dir === "asc" ? "desc" : sort === key ? "asc" : DEFAULT_DIR[key]);
    return `/candidates?${next.toString()}`;
  }

  function SortableHeader({ sortKey, children, className }: { sortKey: SortKey; children: React.ReactNode; className?: string }) {
    const active = sort === sortKey;
    const Icon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
    return (
      <TableHead className={className}>
        <Link
          href={sortLink(sortKey)}
          className={cn("inline-flex items-center gap-1 hover:text-foreground", active && "text-foreground font-semibold")}
        >
          {children}
          <Icon className="h-3 w-3" aria-hidden />
        </Link>
      </TableHead>
    );
  }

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
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHeader sortKey="name">Name</SortableHeader>
                <TableHead>Email</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Current role</TableHead>
                <SortableHeader sortKey="experience" className="text-right">
                  Exp (yrs)
                </SortableHeader>
                <TableHead className="text-center">Jobs</TableHead>
                <SortableHeader sortKey="stage">Highest stage</SortableHeader>
                <SortableHeader sortKey="score" className="text-right">
                  Best AI score
                </SortableHeader>
                <SortableHeader sortKey="priority">Priority</SortableHeader>
                <SortableHeader sortKey="followUp">Next follow-up</SortableHeader>
                <SortableHeader sortKey="applied">Applied</SortableHeader>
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
                  <TableCell className="text-muted-foreground">{r.phone || "—"}</TableCell>
                  <TableCell className="text-muted-foreground">{r.location || "—"}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {r.currentTitle ? (
                      <span>
                        {r.currentTitle}
                        {r.currentEmployer ? ` @ ${r.currentEmployer}` : ""}
                      </span>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.experienceYears !== null ? r.experienceYears.toFixed(1) : <span className="text-muted-foreground">{"—"}</span>}
                  </TableCell>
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
                  <TableCell className="text-muted-foreground">{formatDate(r.appliedAt ?? r.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
