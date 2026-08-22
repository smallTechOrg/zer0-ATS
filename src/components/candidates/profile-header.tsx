import { Badge } from "@/components/ui/badge";
import { MapPin, Phone, Mail, Linkedin, Briefcase } from "lucide-react";

interface ProfileHeaderProps {
  candidate: {
    firstName: string;
    lastName: string;
    email: string;
    phone?: string | null;
    linkedinUrl?: string | null;
    location?: string | null;
    profile?: {
      currentTitle?: string | null;
      totalExperienceYears: number;
    } | null;
  };
  totalScore?: number | null;
}

export function ProfileHeader({ candidate, totalScore }: ProfileHeaderProps) {
  return (
    <div className="flex items-start justify-between">
      <div className="space-y-1">
        <div className="flex items-center gap-3">
          <h2 className="text-2xl font-bold">
            {candidate.firstName} {candidate.lastName}
          </h2>
          {totalScore != null && (
            <Badge variant="secondary" className="text-base px-3 py-1">
              AI Score: {Math.round(totalScore)}
            </Badge>
          )}
        </div>
        {candidate.profile?.currentTitle && (
          <p className="text-muted-foreground flex items-center gap-1">
            <Briefcase className="h-4 w-4" />
            {candidate.profile.currentTitle}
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
        </div>
        {candidate.profile && (
          <p className="text-sm text-muted-foreground">
            {candidate.profile.totalExperienceYears.toFixed(1)} years of experience
          </p>
        )}
      </div>
    </div>
  );
}
