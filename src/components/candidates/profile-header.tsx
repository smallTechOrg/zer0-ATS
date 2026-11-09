import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PriorityBadge } from "@/components/applications/stage-badge";
import { MapPin, Phone, Mail, Linkedin, Github, Briefcase, Download, FolderOpen } from "lucide-react";
import type { ExperienceLevel } from "@/types/prisma-json";

interface ProfileHeaderProps {
  candidate: {
    firstName: string;
    lastName: string;
    email: string;
    phone?: string | null;
    linkedinUrl?: string | null;
    githubUrl?: string | null;
    location?: string | null;
    priority?: string | null;
    resumeUrl?: string | null;
    profile?: {
      currentTitle?: string | null;
      currentEmployer?: string | null;
      totalExperienceYears: number;
      experienceLevel?: string | null;
    } | null;
  };
  /** AI score of the candidate's best-scoring application. */
  totalScore?: number | null;
}

const EXPERIENCE_LEVEL_LABELS: Record<ExperienceLevel, string> = {
  FRESHER: "Fresher",
  ENTRY_LEVEL: "Entry Level",
  MID_LEVEL: "Mid Level",
  SENIOR: "Senior",
  LEAD: "Lead",
};

function experienceLevelLabel(level: string | null | undefined): string | null {
  if (!level) return null;
  return (EXPERIENCE_LEVEL_LABELS as Record<string, string>)[level] ?? level.replace(/_/g, " ");
}

function scoreClasses(total: number): string {
  const rounded = Math.round(total);
  if (rounded >= 70) return "bg-green-100 text-green-800 border-green-200";
  if (rounded >= 40) return "bg-amber-100 text-amber-800 border-amber-200";
  return "bg-red-100 text-red-800 border-red-200";
}

export function ProfileHeader({ candidate, totalScore }: ProfileHeaderProps) {
  const profile = candidate.profile;
  const levelLabel = experienceLevelLabel(profile?.experienceLevel);
  const titleLine = profile?.currentTitle
    ? profile.currentEmployer
      ? `${profile.currentTitle} @ ${profile.currentEmployer}`
      : profile.currentTitle
    : profile?.currentEmployer
      ? `@ ${profile.currentEmployer}`
      : null;

  const resumeUrl = candidate.resumeUrl ?? null;
  const isDriveKey = resumeUrl ? resumeUrl.startsWith("drive:") : false;
  const resumeDriveFileId = isDriveKey && resumeUrl ? resumeUrl.slice("drive:".length) : null;

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-2xl font-bold">
            {candidate.firstName} {candidate.lastName}
          </h2>
          {totalScore != null && (
            <Badge
              variant="outline"
              className={`text-sm px-3 py-1 ${scoreClasses(totalScore)}`}
              title="AI score of best application"
            >
              AI Score: {Math.round(totalScore)}
            </Badge>
          )}
          <PriorityBadge priority={candidate.priority} />
          {levelLabel && <Badge variant="secondary">{levelLabel}</Badge>}
        </div>
        {titleLine && (
          <p className="text-muted-foreground flex items-center gap-1">
            <Briefcase className="h-4 w-4" />
            {titleLine}
          </p>
        )}
        <div className="flex flex-wrap gap-4 text-sm text-muted-foreground mt-2">
          <span className="flex items-center gap-1">
            <Mail className="h-3 w-3" />
            {candidate.email}
          </span>
          {candidate.phone && (
            <span className="flex items-center gap-1">
              <Phone className="h-3 w-3" />
              {candidate.phone}
            </span>
          )}
          {candidate.location && (
            <span className="flex items-center gap-1">
              <MapPin className="h-3 w-3" />
              {candidate.location}
            </span>
          )}
          {candidate.linkedinUrl && (
            <a
              href={candidate.linkedinUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 text-blue-600 hover:underline"
            >
              <Linkedin className="h-3 w-3" />
              LinkedIn
            </a>
          )}
          {candidate.githubUrl && (
            <a
              href={candidate.githubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 text-blue-600 hover:underline"
            >
              <Github className="h-3 w-3" />
              GitHub
            </a>
          )}
        </div>
        {profile && (
          <p className="text-sm text-muted-foreground">
            {profile.totalExperienceYears.toFixed(1)} years of experience
          </p>
        )}
      </div>

      <div className="shrink-0">
        {resumeUrl && !isDriveKey && (
          <Button asChild variant="outline" size="sm">
            <a href={`/uploads/${resumeUrl}`} target="_blank" rel="noopener noreferrer">
              <Download className="h-4 w-4 mr-1" />
              Download resume
            </a>
          </Button>
        )}
        {resumeDriveFileId && (
          <Button asChild variant="outline" size="sm">
            <a href={`https://drive.google.com/file/d/${resumeDriveFileId}/view`} target="_blank" rel="noopener noreferrer">
              <FolderOpen className="h-4 w-4 mr-1" />
              Open in Drive
            </a>
          </Button>
        )}
      </div>
    </div>
  );
}
