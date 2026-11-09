import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { GraduationCap } from "lucide-react";
import type { EducationEntry } from "@/types/prisma-json";

interface ProfileEducationProps {
  entries: EducationEntry[];
  educationLevel: string;
}

export function ProfileEducation({ entries, educationLevel }: ProfileEducationProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <GraduationCap className="h-4 w-4" />
          Education
          <span className="ml-auto text-xs font-normal text-muted-foreground">
            Highest: {educationLevel}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">No education entries parsed.</p>
        ) : (
          entries.map((entry, i) => (
            <div key={i} className="border-l-2 pl-4 space-y-1">
              <p className="font-semibold">{entry.institution}</p>
              {entry.degree && (
                <p className="text-sm">
                  {entry.degree}
                  {entry.field ? ` in ${entry.field}` : ""}
                </p>
              )}
              {entry.graduationYear && (
                <p className="text-xs text-muted-foreground">{entry.graduationYear}</p>
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
