import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface ScoreBreakdownProps {
  score: {
    total: number;
    skillsScore: number;
    experienceScore: number;
    educationScore: number;
    relevanceScore: number;
    skillsReasoning: string;
    experienceReasoning: string;
    educationReasoning: string;
    relevanceReasoning: string;
    includedFormAnswers: boolean;
    scoredAt: Date | string;
  };
}

function ScoreBar({ label, score, reasoning }: { label: string; score: number; reasoning: string }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="font-semibold">{Math.round(score)}/100</span>
      </div>
      <div className="h-2 bg-muted rounded-full overflow-hidden">
        <div
          className="h-full bg-primary rounded-full transition-all"
          style={{ width: `${score}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground">{reasoning}</p>
    </div>
  );
}

export function ScoreBreakdown({ score }: ScoreBreakdownProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between">
          <span>AI Score Breakdown</span>
          <span className="text-3xl font-bold">{Math.round(score.total)}</span>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Scored {new Date(score.scoredAt).toLocaleString()}
          {score.includedFormAnswers ? " · Includes form answers" : ""}
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        <ScoreBar label="Skills Match" score={score.skillsScore} reasoning={score.skillsReasoning} />
        <ScoreBar label="Experience" score={score.experienceScore} reasoning={score.experienceReasoning} />
        <ScoreBar label="Education" score={score.educationScore} reasoning={score.educationReasoning} />
        <ScoreBar label="Role Relevance" score={score.relevanceScore} reasoning={score.relevanceReasoning} />
      </CardContent>
    </Card>
  );
}
