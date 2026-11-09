import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { ProfileHeader } from "@/components/candidates/profile-header";
import { ProfileDetailsForm } from "@/components/candidates/profile-details-form";
import { ProfileExperience } from "@/components/candidates/profile-experience";
import { ProfileEducation } from "@/components/candidates/profile-education";
import { ProfileSkills } from "@/components/candidates/profile-skills";
import StageBadge, { DecisionBadge, RatingBadge } from "@/components/applications/stage-badge";
import { aggregateFeedback } from "@/lib/pipeline/feedback-aggregate";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ExperienceEntry, EducationEntry, NotableProject } from "@/types/prisma-json";

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ id: string }>;
}

/** Parse a JSON-serialised array column; anything malformed yields `[]`. */
function parseArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

function toIsoDate(date: Date | null | undefined): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

function formatDate(date: Date | null | undefined): string {
  if (!date) return "—";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export default async function CandidateDetailPage({ params }: PageProps) {
  const { id } = await params;

  const candidate = await prisma.candidate.findUnique({
    where: { id },
    include: {
      profile: true,
      applications: {
        include: {
          job: { select: { id: true, title: true } },
          score: { select: { total: true } },
          feedbacks: { select: { rating: true, criteriaScores: true } },
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!candidate) {
    notFound();
  }

  const profile = candidate.profile;

  // ── Parse every JSON column ─────────────────────────────────────────────────
  const skills = parseArray<string>(profile?.skills);
  const experienceEntries = parseArray<ExperienceEntry>(profile?.experienceEntries);
  const educationEntries = parseArray<EducationEntry>(profile?.educationEntries);
  const programmingLanguages = parseArray<string>(profile?.programmingLanguages);
  const frameworksTools = parseArray<string>(profile?.frameworksTools);
  const certifications = parseArray<string>(profile?.certifications);
  const notableProjects = parseArray<NotableProject>(profile?.notableProjects);
  const adminEditedFields = parseArray<string>(profile?.adminEditedFields);

  // ── Applications with derived values ───────────────────────────────────────
  const applications = candidate.applications.map((app) => ({
    id: app.id,
    jobTitle: app.job.title,
    stage: app.stage,
    scoreTotal: app.score?.total ?? null,
    hiringDecision: app.hiringDecision,
    appliedAt: app.appliedAt,
    feedback: aggregateFeedback(app.feedbacks),
  }));

  const scores = applications
    .map((a) => a.scoreTotal)
    .filter((s): s is number => typeof s === "number");
  const bestScore = scores.length > 0 ? Math.max(...scores) : null;

  return (
    <div className="space-y-6">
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
        totalScore={bestScore}
      />

      {/* Recruiter fields + editable profile details (covers the no-profile case too) */}
      <ProfileDetailsForm
        candidateId={candidate.id}
        hasProfile={Boolean(profile)}
        hasResumeText={Boolean(candidate.rawResumeText)}
        recruiter={{
          priority: candidate.priority,
          nextFollowUpDate: toIsoDate(candidate.nextFollowUpDate),
          recruiterNotes: candidate.recruiterNotes,
        }}
        profile={{
          currentEmployer: profile?.currentEmployer ?? null,
          currentTitle: profile?.currentTitle ?? null,
          totalExperienceYears: profile?.totalExperienceYears ?? null,
          relevantExperienceYears: profile?.relevantExperienceYears ?? null,
          experienceLevel: profile?.experienceLevel ?? null,
          degree: profile?.degree ?? null,
          fieldOfStudy: profile?.fieldOfStudy ?? null,
          institution: profile?.institution ?? null,
          graduationYear: profile?.graduationYear ?? null,
          cgpa: profile?.cgpa ?? null,
          programmingLanguages,
          frameworksTools,
          certifications,
          notableProjects,
        }}
        adminEditedFields={adminEditedFields}
      />

      {/* AI Summary */}
      {profile?.summary && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">AI Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm whitespace-pre-wrap">{profile.summary}</p>
          </CardContent>
        </Card>
      )}

      {!profile && (
        <Card>
          <CardContent className="py-8 text-center space-y-2">
            <p className="font-medium">Resume not yet parsed</p>
            <p className="text-sm text-muted-foreground">
              {candidate.rawResumeText
                ? "AI parsing is in progress or failed. Use “Re-parse resume” above, or fill in the profile details manually."
                : "Upload a resume above to parse it with AI, or fill in the profile details manually."}
            </p>
          </CardContent>
        </Card>
      )}

      {profile && (
        <div className="grid grid-cols-1 gap-6">
          <ProfileSkills skills={skills} />
          <ProfileExperience entries={experienceEntries} />
          <ProfileEducation entries={educationEntries} educationLevel={profile.educationLevel} />
        </div>
      )}

      {/* Applications */}
      <Card>
        <CardHeader>
          <CardTitle>
            Applications
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {applications.length}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {applications.length === 0 ? (
            <p className="text-sm text-muted-foreground">No applications yet.</p>
          ) : (
            applications.map((app) => (
              <div
                key={app.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-4"
              >
                <div className="space-y-1.5 min-w-0">
                  <p className="font-medium text-sm truncate">{app.jobTitle}</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <StageBadge stage={app.stage} />
                    <DecisionBadge decision={app.hiringDecision} />
                    <span className="text-xs text-muted-foreground">
                      Applied {formatDate(app.appliedAt)}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {app.scoreTotal != null ? (
                    <Badge variant="secondary">AI score {Math.round(app.scoreTotal)}</Badge>
                  ) : (
                    <Badge variant="outline" className="text-muted-foreground">
                      Not scored
                    </Badge>
                  )}
                  {app.feedback.averageRating != null ? (
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <RatingBadge rating={Math.round(app.feedback.averageRating)} />
                      {app.feedback.averageRating.toFixed(1)} / 4 · {app.feedback.count}{" "}
                      {app.feedback.count === 1 ? "interviewer" : "interviewers"}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">No feedback</span>
                  )}
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/applications/${app.id}`}>View Full Application</Link>
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
