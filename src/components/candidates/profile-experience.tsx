import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Briefcase } from "lucide-react";
import type { ExperienceEntry } from "@/types/prisma-json";

interface ProfileExperienceProps {
  entries: ExperienceEntry[];
}

export function ProfileExperience({ entries }: ProfileExperienceProps) {
  if (entries.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Briefcase className="h-4 w-4" />
            Experience
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">No experience entries parsed.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Briefcase className="h-4 w-4" />
          Experience
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {entries.map((entry, i) => (
          <div key={i} className="border-l-2 pl-4 space-y-1">
            <p className="font-semibold">{entry.title}</p>
            <p className="text-sm text-muted-foreground">{entry.company}</p>
            <p className="text-xs text-muted-foreground">
              {entry.startDate} – {entry.endDate ?? "Present"}
            </p>
            {entry.description && (
              <p className="text-sm mt-1">{entry.description}</p>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
