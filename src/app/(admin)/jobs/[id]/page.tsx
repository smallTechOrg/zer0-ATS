import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { JobStatusBadge } from "@/components/jobs/job-status-badge";
import { CandidatesTable, type CandidateRow } from "@/components/jobs/candidates-table";
import { ProcessCard } from "@/components/jobs/process-card";
import { DrivePanel } from "@/components/jobs/drive-panel";
import { Plus, Settings2 } from "lucide-react";

interface PageProps {
  params: Promise<{ id: string }>;
}

function parseStringArray(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export default async function JobDetailPage({ params }: PageProps) {
  const { id } = await params;

  const [job, org] = await Promise.all([
    prisma.job.findUnique({
      where: { id },
      include: {
        scoringCriteria: true,
        applications: {
          include: {
            candidate: { select: { id: true, firstName: true, lastName: true, email: true, priority: true } },
            score: { select: { total: true } },
            feedbacks: { select: { rating: true } },
            formResponse: { select: { id: true } },
          },
          orderBy: { appliedAt: "desc" },
        },
      },
    }),
    prisma.orgSettings.findUnique({ where: { id: "singleton" }, select: { calendlyUrl: true } }),
  ]);

  if (!job) {
    notFound();
  }

  const rows: CandidateRow[] = job.applications.map((app) => {
    const ratings = app.feedbacks.map((f) => f.rating);
    const avgRating = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null;
    return {
      id: app.id,
      candidateId: app.candidate.id,
      firstName: app.candidate.firstName,
      lastName: app.candidate.lastName,
      email: app.candidate.email,
      stage: app.stage,
      scoreTotal: app.score?.total ?? null,
      avgRating,
      feedbackCount: ratings.length,
      hasFormResponse: Boolean(app.formResponse),
      appliedAt: app.appliedAt.toISOString(),
      priority: app.candidate.priority,
    };
  });

  const criteria = job.scoringCriteria;
  const requiredSkills = criteria ? parseStringArray(criteria.requiredSkills) : [];
  const preferredSkills = criteria ? parseStringArray(criteria.preferredSkills) : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold">{job.title}</h1>
            <JobStatusBadge status={job.status} />
          </div>
          <p className="text-muted-foreground text-sm mt-1">
            {rows.length} application{rows.length !== 1 ? "s" : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <Link href={`/jobs/${id}/scoring`}>
            <Button variant="outline" size="sm">
              <Settings2 className="h-4 w-4 mr-2" />
              Scoring Criteria
            </Button>
          </Link>
          <Link href={`/candidates?jobId=${id}`}>
            <Button size="sm">
              <Plus className="h-4 w-4 mr-2" />
              Add Candidate
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Left / main */}
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Job Description</CardTitle>
            </CardHeader>
            <CardContent>
              {job.description ? (
                <p className="text-sm whitespace-pre-wrap text-muted-foreground">{job.description}</p>
              ) : (
                <p className="text-sm text-muted-foreground italic">No description yet.</p>
              )}
            </CardContent>
          </Card>

          <CandidatesTable jobId={id} rows={rows} hasFormUrl={Boolean(job.screeningFormUrl)} />
        </div>

        {/* Right / sidebar */}
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <CardTitle className="text-base">Scoring Criteria</CardTitle>
              <Link href={`/jobs/${id}/scoring`} className="text-xs text-primary hover:underline">
                Edit
              </Link>
            </CardHeader>
            <CardContent className="text-sm space-y-3">
              {criteria ? (
                <>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <dt className="text-muted-foreground">Skills</dt>
                    <dd className="text-right font-medium">{Math.round(criteria.skillsWeight * 100)}%</dd>
                    <dt className="text-muted-foreground">Experience</dt>
                    <dd className="text-right font-medium">{Math.round(criteria.experienceWeight * 100)}%</dd>
                    <dt className="text-muted-foreground">Education</dt>
                    <dd className="text-right font-medium">{Math.round(criteria.educationWeight * 100)}%</dd>
                    <dt className="text-muted-foreground">Relevance</dt>
                    <dd className="text-right font-medium">{Math.round(criteria.relevanceWeight * 100)}%</dd>
                  </dl>
                  <div className="text-xs space-y-1">
                    <p>
                      <span className="text-muted-foreground">Required: </span>
                      {requiredSkills.length ? requiredSkills.join(", ") : "—"}
                    </p>
                    <p>
                      <span className="text-muted-foreground">Preferred: </span>
                      {preferredSkills.length ? preferredSkills.join(", ") : "—"}
                    </p>
                    <p>
                      <span className="text-muted-foreground">Min experience: </span>
                      {criteria.minExperienceYears != null ? `${criteria.minExperienceYears} yrs` : "—"}
                      <span className="text-muted-foreground"> · Min education: </span>
                      {criteria.minEducationLevel}
                    </p>
                  </div>
                </>
              ) : (
                <p className="text-muted-foreground text-xs">
                  Using default weights.{" "}
                  <Link href={`/jobs/${id}/scoring`} className="underline">
                    Configure
                  </Link>
                </p>
              )}
            </CardContent>
          </Card>

          <ProcessCard
            jobId={id}
            screeningFormUrl={job.screeningFormUrl}
            calendlyUrl={job.calendlyUrl}
            assignmentText={job.assignmentText}
            orgCalendlyUrl={org?.calendlyUrl ?? null}
          />

          <DrivePanel
            jobId={id}
            driveFolderId={job.driveFolderId}
            trackerSheetId={job.trackerSheetId}
            masterTabName={job.masterTabName}
            statusTabName={job.statusTabName}
            responsesTabName={job.responsesTabName}
            lastSyncAt={job.lastSyncAt ? job.lastSyncAt.toISOString() : null}
          />
        </div>
      </div>
    </div>
  );
}
