import { prisma } from "@/lib/prisma";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Briefcase, Users, Activity, Clock } from "lucide-react";
import Link from "next/link";

// ── Types ────────────────────────────────────────────────────────────────────

type Stage =
  | "APPLIED"
  | "SCREENING"
  | "SHORTLISTED"
  | "INTERVIEW_SCHEDULED"
  | "HIRED"
  | "REJECTED";

type BadgeVariant = "default" | "secondary" | "destructive" | "outline";

// ── Constants ─────────────────────────────────────────────────────────────────

const STAGE_ORDER: Stage[] = [
  "APPLIED",
  "SCREENING",
  "SHORTLISTED",
  "INTERVIEW_SCHEDULED",
  "HIRED",
  "REJECTED",
];

const STAGE_LABELS: Record<Stage, string> = {
  APPLIED: "Applied",
  SCREENING: "Screening",
  SHORTLISTED: "Shortlisted",
  INTERVIEW_SCHEDULED: "Interview Scheduled",
  HIRED: "Hired",
  REJECTED: "Rejected",
};

const STAGE_BADGE_VARIANT: Record<Stage, BadgeVariant> = {
  APPLIED: "secondary",
  SCREENING: "default",
  SHORTLISTED: "default",
  INTERVIEW_SCHEDULED: "default",
  HIRED: "default",
  REJECTED: "destructive",
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function relativeTime(date: Date): string {
  const now = Date.now();
  const diffMs = now - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffSec < 60) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHr < 24) return `${diffHr}h ago`;
  if (diffDay < 30) return `${diffDay}d ago`;
  return date.toLocaleDateString();
}

function isStage(value: string): value is Stage {
  return (STAGE_ORDER as string[]).includes(value);
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function DashboardPage() {
  const [openJobsCount, stageGroups, recentApplications] = await Promise.all([
    prisma.job.count({ where: { status: "OPEN" } }),

    prisma.application.groupBy({
      by: ["stage"],
      _count: { _all: true },
    }),

    prisma.application.findMany({
      orderBy: { updatedAt: "desc" },
      take: 5,
      include: {
        candidate: { select: { firstName: true, lastName: true } },
        job: { select: { title: true } },
      },
    }),
  ]);

  // Build a map of stage → count, defaulting to 0 for missing stages.
  const stageCounts: Record<Stage, number> = {
    APPLIED: 0,
    SCREENING: 0,
    SHORTLISTED: 0,
    INTERVIEW_SCHEDULED: 0,
    HIRED: 0,
    REJECTED: 0,
  };
  for (const group of stageGroups) {
    if (isStage(group.stage)) {
      stageCounts[group.stage] = group._count._all;
    }
  }

  const totalCandidatesInPipeline = Object.values(stageCounts).reduce(
    (sum, n) => sum + n,
    0
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Overview of your hiring pipeline.
        </p>
      </div>

      {/* Row 1: Top-level stat cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Open Jobs
            </CardTitle>
            <Briefcase className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{openJobsCount}</div>
            <Link
              href="/jobs"
              className="text-xs text-primary hover:underline"
            >
              View all jobs →
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              In Pipeline
            </CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{totalCandidatesInPipeline}</div>
            <Link
              href="/candidates"
              className="text-xs text-primary hover:underline"
            >
              View candidates →
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Hired
            </CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-green-600">
              {stageCounts.HIRED}
            </div>
            <p className="text-xs text-muted-foreground">Total hired</p>
          </CardContent>
        </Card>
      </div>

      {/* Row 2: Candidates by stage (3-column grid) */}
      <div>
        <h2 className="text-base font-semibold mb-3">Candidates by Stage</h2>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          {STAGE_ORDER.map((stage) => (
            <Card key={stage} className="relative overflow-hidden">
              <CardHeader className="pb-1">
                <CardTitle className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  {STAGE_LABELS[stage]}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <span
                  className={
                    stage === "HIRED"
                      ? "text-2xl font-bold text-green-600"
                      : stage === "REJECTED"
                      ? "text-2xl font-bold text-destructive"
                      : "text-2xl font-bold"
                  }
                >
                  {stageCounts[stage]}
                </span>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      {/* Row 3: Recent activity */}
      <div>
        <div className="flex items-center gap-2 mb-3">
          <Clock className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-base font-semibold">Recent Activity</h2>
        </div>

        {recentApplications.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">
              No applications yet.
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="text-left px-4 py-3 font-medium text-muted-foreground">
                      Candidate
                    </th>
                    <th className="text-left px-4 py-3 font-medium text-muted-foreground">
                      Job
                    </th>
                    <th className="text-left px-4 py-3 font-medium text-muted-foreground">
                      Stage
                    </th>
                    <th className="text-right px-4 py-3 font-medium text-muted-foreground">
                      Updated
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {recentApplications.map((app) => {
                    const stage = isStage(app.stage) ? app.stage : "APPLIED";
                    return (
                      <tr
                        key={app.id}
                        className="border-b last:border-0 hover:bg-muted/40 transition-colors"
                      >
                        <td className="px-4 py-3 font-medium">
                          {app.candidate.firstName} {app.candidate.lastName}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {app.job.title}
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            variant={STAGE_BADGE_VARIANT[stage]}
                            className={
                              stage === "HIRED"
                                ? "bg-green-100 text-green-800 hover:bg-green-100"
                                : undefined
                            }
                          >
                            {STAGE_LABELS[stage]}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-right text-muted-foreground whitespace-nowrap">
                          {relativeTime(app.updatedAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
