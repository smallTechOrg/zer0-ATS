import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { ScoreBreakdown } from "@/components/applications/score-breakdown";
import { StageHistory } from "@/components/applications/stage-history";
import { StageSelect } from "@/components/applications/stage-select";
import { EmailLog } from "@/components/applications/email-log";
import { ManualScorePanel } from "@/components/candidates/manual-score-panel";
import { ProfileHeader } from "@/components/candidates/profile-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { PipelineStage, ExperienceEntry, EducationEntry } from "@/types/prisma-json";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function ApplicationDetailPage({ params }: PageProps) {
  const { id } = await params;

  const application = await prisma.application.findUnique({
    where: { id },
    include: {
      candidate: { include: { profile: true } },
      job: true,
      score: true,
      stageHistory: { orderBy: { changedAt: "asc" } },
      emailLogs: { orderBy: { sentAt: "desc" } },
      formResponses: true,
    },
  });

  if (!application) {
    notFound();
  }

  const { candidate, job, score } = application;
  const profile = candidate.profile;

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <div className="text-sm text-muted-foreground">
        <Link href={`/jobs/${job.id}`} className="hover:underline">{job.title}</Link>
        {" / "}
        <Link href={`/candidates/${candidate.id}`} className="hover:underline">
          {candidate.firstName} {candidate.lastName}
        </Link>
        {" / Application"}
      </div>

      <ProfileHeader
        candidate={{
          ...candidate,
          profile: profile
            ? {
                currentTitle: profile.currentTitle,
                totalExperienceYears: profile.totalExperienceYears,
              }
            : null,
        }}
        totalScore={score?.total}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main column */}
        <div className="lg:col-span-2 space-y-6">
          {score ? (
            <ScoreBreakdown score={score} />
          ) : (
            <Card>
              <CardContent className="py-8 text-center">
                <p className="text-sm text-muted-foreground">
                  AI score not yet available.
                  {profile
                    ? " Scoring may be in progress."
                    : " Upload and parse a resume first."}
                </p>
              </CardContent>
            </Card>
          )}

          <StageHistory history={application.stageHistory} />
          <EmailLog logs={application.emailLogs} />
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          <StageSelect
            applicationId={id}
            currentStage={application.stage as PipelineStage}
          />
          <ManualScorePanel
            applicationId={id}
            initialScore={application.manualScore}
            initialNotes={application.manualNotes}
          />
          {/* Application info */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Application Info</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div>
                <span className="text-muted-foreground">Job:</span>{" "}
                <Link href={`/jobs/${job.id}`} className="hover:underline font-medium">
                  {job.title}
                </Link>
              </div>
              <div>
                <span className="text-muted-foreground">Applied:</span>{" "}
                {new Date(application.createdAt).toLocaleDateString()}
              </div>
              <div>
                <span className="text-muted-foreground">Form Token:</span>{" "}
                <code className="text-xs bg-muted px-1 rounded">{application.formToken}</code>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
