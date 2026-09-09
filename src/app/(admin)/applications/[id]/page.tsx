import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { aggregateFeedback, serializeFeedback } from "@/lib/pipeline/feedback-aggregate";
import { jobDriveLinks } from "@/lib/google/job-sync-state";
import { ScoreBreakdown } from "@/components/applications/score-breakdown";
import { ReScoreButton } from "@/components/applications/re-score-button";
import { FormResponses } from "@/components/applications/form-responses";
import { FeedbackPanel } from "@/components/applications/feedback-panel";
import { StageHistory } from "@/components/applications/stage-history";
import { EmailLog } from "@/components/applications/email-log";
import { StageSelect } from "@/components/applications/stage-select";
import { EmailActions } from "@/components/applications/email-actions";
import { HiringDecision } from "@/components/applications/hiring-decision";
import { TimelineDates } from "@/components/applications/timeline-dates";
import { DriveLinks } from "@/components/applications/drive-links";
import { SyncConflictsCard } from "@/components/applications/sync-conflicts-card";
import { RecruiterNotesPanel } from "@/components/candidates/recruiter-notes-panel";
import { ProfileHeader } from "@/components/candidates/profile-header";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { FormAnswer, HiringDecision as HiringDecisionValue, PipelineStage } from "@/types/prisma-json";

// Session check: handled by src/app/(admin)/layout.tsx (redirects to /login),
// same as the other admin pages.

interface PageProps {
  params: Promise<{ id: string }>;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default async function ApplicationDetailPage({ params }: PageProps) {
  const { id } = await params;

  const [application, settings] = await Promise.all([
    prisma.application.findUnique({
      where: { id },
      include: {
        candidate: { include: { profile: true } },
        job: { include: { scoringCriteria: true } },
        score: true,
        stageHistory: { orderBy: { changedAt: "asc" } },
        emailLogs: { orderBy: { sentAt: "desc" } },
        formResponse: true,
        feedbacks: { orderBy: { submittedAt: "asc" } },
      },
    }),
    prisma.orgSettings.findUnique({
      where: { id: "singleton" },
      select: { smtpHost: true, calendlyUrl: true },
    }),
  ]);

  if (!application) {
    notFound();
  }

  const { candidate, job, score, formResponse, feedbacks, stageHistory, emailLogs } = application;
  const profile = candidate.profile;
  const stage = application.stage as PipelineStage;

  const feedbackItems = feedbacks.map(serializeFeedback);
  const feedbackSummary = aggregateFeedback(feedbacks);
  const wasInterviewed =
    application.interviewAt !== null || stageHistory.some((h) => h.toStage === "INTERVIEW_SCHEDULED");
  const smtpConfigured = !!settings?.smtpHost;
  const hasFormUrl = !!job.screeningFormUrl;
  const hasCalendly = !!(job.calendlyUrl ?? settings?.calendlyUrl);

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
          firstName: candidate.firstName,
          lastName: candidate.lastName,
          email: candidate.email,
          phone: candidate.phone,
          linkedinUrl: candidate.linkedinUrl,
          githubUrl: candidate.githubUrl,
          location: candidate.location,
          priority: candidate.priority,
          resumeUrl: candidate.resumeUrl,
          profile: profile
            ? {
                currentTitle: profile.currentTitle,
                currentEmployer: profile.currentEmployer,
                totalExperienceYears: profile.totalExperienceYears,
                experienceLevel: profile.experienceLevel,
              }
            : null,
        }}
        totalScore={score?.total}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main column */}
        <div className="lg:col-span-2 space-y-6">
          {/* 1. AI Score Breakdown + badge + Re-score */}
          <div className="space-y-2">
            {score ? (
              <ScoreBreakdown score={score} />
            ) : (
              <Card>
                <CardContent className="py-8 text-center">
                  <p className="text-sm text-muted-foreground">
                    AI score not yet available.
                    {profile ? " Scoring may be in progress." : " Upload and parse a resume first."}
                  </p>
                </CardContent>
              </Card>
            )}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                {score?.includedFormAnswers ? (
                  <>
                    <Badge variant="secondary" className="text-xs">Includes form answers</Badge>
                    <span>Score incorporates screening form responses</span>
                  </>
                ) : (
                  <span>Re-scoring will include form answers once a form response exists.</span>
                )}
              </div>
              <ReScoreButton applicationId={id} hasProfile={profile !== null} />
            </div>
          </div>

          {/* 2. Screening form answers */}
          <FormResponses
            applicationId={id}
            jobId={job.id}
            stage={stage}
            formResponse={
              formResponse
                ? {
                    submittedAt: formResponse.submittedAt,
                    source: formResponse.source,
                    answers: parseJson<FormAnswer[]>(formResponse.answers, []),
                  }
                : null
            }
          />

          {/* 3. Interview feedback */}
          <FeedbackPanel applicationId={id} feedbacks={feedbackItems} summary={feedbackSummary} />

          {/* 4. Stage history */}
          <StageHistory history={stageHistory} />

          {/* 5. Email log */}
          <EmailLog logs={emailLogs} />
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          <StageSelect applicationId={id} currentStage={stage} interviewAt={application.interviewAt} />

          <EmailActions
            applicationId={id}
            stage={stage}
            hasFormUrl={hasFormUrl}
            hasCalendly={hasCalendly}
            hasInterviewAt={application.interviewAt !== null}
            wasInterviewed={wasInterviewed}
            smtpConfigured={smtpConfigured}
          />

          <HiringDecision
            applicationId={id}
            decision={application.hiringDecision as HiringDecisionValue}
            notes={application.hiringDecisionNotes}
            decidedAt={application.decidedAt}
          />

          <TimelineDates
            applicationId={id}
            appliedAt={application.appliedAt}
            screeningSentAt={application.screeningSentAt}
            formFilledAt={application.formFilledAt}
            interviewAt={application.interviewAt}
            decidedAt={application.decidedAt}
          />

          <RecruiterNotesPanel applicationId={id} initialNotes={application.manualNotes} />

          <DriveLinks
            applicationId={id}
            jdLink={jobDriveLinks(job).jd}
            jobFolderLink={jobDriveLinks(job).folder}
            submissionDocId={application.submissionDocId}
            feedbackDocId={application.feedbackDocId}
            feedbackDocSyncedAt={application.feedbackDocSyncedAt ? application.feedbackDocSyncedAt.toISOString() : null}
          />
          <SyncConflictsCard jobId={job.id} applicationId={id} />
        </div>
      </div>
    </div>
  );
}
