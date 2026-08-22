import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { ProfileHeader } from "@/components/candidates/profile-header";
import { ProfileExperience } from "@/components/candidates/profile-experience";
import { ProfileEducation } from "@/components/candidates/profile-education";
import { ProfileSkills } from "@/components/candidates/profile-skills";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { ExperienceEntry, EducationEntry } from "@/types/prisma-json";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function CandidateDetailPage({ params }: PageProps) {
  const { id } = await params;

  const candidate = await prisma.candidate.findUnique({
    where: { id },
    include: {
      profile: true,
      applications: {
        include: {
          job: true,
          score: true,
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!candidate) {
    notFound();
  }

  const profile = candidate.profile;
  const skills: string[] = profile ? JSON.parse(profile.skills) : [];
  const experienceEntries: ExperienceEntry[] = profile
    ? JSON.parse(profile.experienceEntries)
    : [];
  const educationEntries: EducationEntry[] = profile
    ? JSON.parse(profile.educationEntries)
    : [];

  const topScore = candidate.applications
    .map((a) => a.score?.total)
    .filter((s) => s != null)[0];

  return (
    <div className="space-y-6">
      <ProfileHeader
        candidate={{
          ...candidate,
          profile: profile
            ? { currentTitle: profile.currentTitle, totalExperienceYears: profile.totalExperienceYears }
            : null,
        }}
        totalScore={topScore}
      />

      {/* AI Summary */}
      {profile?.summary && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">AI Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm">{profile.summary}</p>
          </CardContent>
        </Card>
      )}

      {!profile && (
        <Card>
          <CardContent className="py-6">
            <p className="text-sm text-muted-foreground text-center">
              AI parsing is in progress or the resume could not be parsed.
              The profile will appear here once parsing completes.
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
          <CardTitle>Applications</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {candidate.applications.length === 0 ? (
            <p className="text-sm text-muted-foreground">No applications.</p>
          ) : (
            candidate.applications.map((app) => (
              <div key={app.id} className="flex items-center justify-between border rounded-md p-3">
                <div>
                  <p className="font-medium text-sm">{app.job.title}</p>
                  <p className="text-xs text-muted-foreground">{app.stage.replace(/_/g, " ")}</p>
                </div>
                <div className="flex items-center gap-2">
                  {app.score && (
                    <Badge variant="secondary">Score: {Math.round(app.score.total)}</Badge>
                  )}
                  <Link href={`/applications/${app.id}`} className="text-sm text-primary hover:underline">
                    View
                  </Link>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
