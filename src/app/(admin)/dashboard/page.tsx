import Link from "next/link";
import {
  Briefcase,
  Users,
  ClipboardList,
  Star,
  CalendarClock,
  Award,
  Bell,
  Clock,
  RefreshCw,
} from "lucide-react";
import { prisma } from "@/lib/prisma";
import { aggregateFeedback } from "@/lib/pipeline/feedback-aggregate";
import StageBadge, { PriorityBadge, ScoreBadge } from "@/components/applications/stage-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDate(date: Date): string {
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function isOverdue(date: Date, today: Date): boolean {
  return date.getTime() < today.getTime();
}

function StatCard({
  title,
  value,
  icon: Icon,
  href,
  hint,
  valueClass,
}: {
  title: string;
  value: number;
  icon: typeof Briefcase;
  href?: string;
  hint?: string;
  valueClass?: string;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
      </CardHeader>
      <CardContent>
        <div className={`text-3xl font-bold ${valueClass ?? ""}`}>{value}</div>
        {href ? (
          <Link href={href} className="text-xs text-primary hover:underline">
            {hint ?? "View"} →
          </Link>
        ) : hint ? (
          <p className="text-xs text-muted-foreground">{hint}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function DashboardPage() {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endOfToday = new Date(startOfToday.getTime() + 24 * 60 * 60 * 1000);
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const startOfNextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);

  const [
    openJobsCount,
    totalCandidates,
    awaitingForm,
    shortlisted,
    interviewsScheduled,
    hiredThisMonth,
    followUps,
    recentApplications,
  ] = await Promise.all([
    prisma.job.count({ where: { status: "OPEN" } }),
    prisma.candidate.count(),
    prisma.application.count({ where: { stage: "SCREENING_SENT" } }),
    prisma.application.count({ where: { stage: "SHORTLISTED" } }),
    prisma.application.count({ where: { stage: "INTERVIEW_SCHEDULED" } }),
    prisma.application.count({
      where: { stage: "HIRED", decidedAt: { gte: startOfMonth, lt: startOfNextMonth } },
    }),
    prisma.candidate.findMany({
      where: { nextFollowUpDate: { lt: endOfToday } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        priority: true,
        nextFollowUpDate: true,
        applications: {
          select: { job: { select: { title: true } } },
          orderBy: { updatedAt: "desc" },
        },
      },
      orderBy: { nextFollowUpDate: "asc" },
      take: 20,
    }),
    prisma.application.findMany({
      orderBy: { appliedAt: "desc" },
      take: 8,
      include: {
        candidate: { select: { id: true, firstName: true, lastName: true } },
        job: { select: { title: true } },
        score: { select: { total: true } },
        feedbacks: { select: { rating: true, criteriaScores: true } },
      },
    }),
  ]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Dashboard</h1>
          <p className="text-muted-foreground text-sm mt-1">Overview of your hiring pipeline.</p>
        </div>
        <Button type="button" variant="outline" disabled title="Available in Phase 5">
          <RefreshCw className="h-4 w-4 mr-2" aria-hidden />
          Sync all
        </Button>
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <StatCard title="Open Jobs" value={openJobsCount} icon={Briefcase} href="/jobs" hint="View all jobs" />
        <StatCard
          title="Total Candidates"
          value={totalCandidates}
          icon={Users}
          href="/candidates"
          hint="View candidates"
        />
        <StatCard
          title="Awaiting Form"
          value={awaitingForm}
          icon={ClipboardList}
          hint="Screening email sent, form not yet filled"
        />
        <StatCard title="Shortlisted" value={shortlisted} icon={Star} href="/pipeline" hint="Open pipeline" />
        <StatCard
          title="Interviews Scheduled"
          value={interviewsScheduled}
          icon={CalendarClock}
          href="/pipeline"
          hint="Open pipeline"
        />
        <StatCard
          title="Hired this month"
          value={hiredThisMonth}
          icon={Award}
          hint={now.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}
          valueClass="text-green-600"
        />
      </div>

      {/* Follow-ups due */}
      <div>
        <div className="flex items-center gap-2 mb-3">
          <Bell className="h-4 w-4 text-muted-foreground" aria-hidden />
          <h2 className="text-base font-semibold">Follow-ups due</h2>
        </div>
        {followUps.length === 0 ? (
          <Card>
            <CardContent className="py-6 text-center text-sm text-muted-foreground">No follow-ups due.</CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0">
              <ul className="divide-y">
                {followUps.map((c) => {
                  const titles = Array.from(new Set(c.applications.map((a) => a.job.title)));
                  const due = c.nextFollowUpDate as Date;
                  return (
                    <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
                      <Link href={`/candidates/${c.id}`} className="font-medium hover:underline">
                        {c.firstName} {c.lastName}
                      </Link>
                      <span className="text-muted-foreground">
                        {titles.length > 0 ? titles.join(", ") : "No applications"}
                      </span>
                      <PriorityBadge priority={c.priority} />
                      <span
                        className={`ml-auto whitespace-nowrap text-xs ${
                          isOverdue(due, startOfToday) ? "text-destructive font-medium" : "text-muted-foreground"
                        }`}
                      >
                        {isOverdue(due, startOfToday) ? "Overdue · " : "Due · "}
                        {formatDate(due)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Recent applications */}
      <div>
        <div className="flex items-center gap-2 mb-3">
          <Clock className="h-4 w-4 text-muted-foreground" aria-hidden />
          <h2 className="text-base font-semibold">Recent Applications</h2>
        </div>

        {recentApplications.length === 0 ? (
          <Card>
            <CardContent className="py-8 text-center text-sm text-muted-foreground">No applications yet.</CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="text-left px-4 py-3 font-medium text-muted-foreground">Candidate</th>
                    <th className="text-left px-4 py-3 font-medium text-muted-foreground">Job</th>
                    <th className="text-left px-4 py-3 font-medium text-muted-foreground">Stage</th>
                    <th className="text-left px-4 py-3 font-medium text-muted-foreground">AI Score</th>
                    <th className="text-left px-4 py-3 font-medium text-muted-foreground">Avg Rating</th>
                    <th className="text-right px-4 py-3 font-medium text-muted-foreground">Applied</th>
                  </tr>
                </thead>
                <tbody>
                  {recentApplications.map((app) => {
                    const summary = aggregateFeedback(app.feedbacks);
                    return (
                      <tr key={app.id} className="border-b last:border-0 hover:bg-muted/40 transition-colors">
                        <td className="px-4 py-3 font-medium">
                          <Link href={`/applications/${app.id}`} className="hover:underline">
                            {app.candidate.firstName} {app.candidate.lastName}
                          </Link>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{app.job.title}</td>
                        <td className="px-4 py-3">
                          <StageBadge stage={app.stage} />
                        </td>
                        <td className="px-4 py-3">
                          {app.score ? (
                            <ScoreBadge total={app.score.total} />
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {summary.averageRating !== null ? (
                            <span title={`${summary.count} feedback${summary.count === 1 ? "" : "s"}`}>
                              {summary.averageRating.toFixed(1)}/4
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right text-muted-foreground whitespace-nowrap">
                          {formatDate(app.appliedAt)}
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
