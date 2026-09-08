import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ArrowRight, Clock } from "lucide-react";
import { STAGE_LABELS, type PipelineStage } from "@/types/prisma-json";

interface StageHistoryEntry {
  id: string;
  fromStage: string | null;
  toStage: string;
  note: string | null;
  changedAt: Date | string;
}

interface StageHistoryProps {
  history: StageHistoryEntry[];
}

function label(stage: string): string {
  return STAGE_LABELS[stage as PipelineStage] ?? stage.replace(/_/g, " ");
}

export function StageHistory({ history }: StageHistoryProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <Clock className="h-4 w-4" />
          Stage History
        </CardTitle>
      </CardHeader>
      <CardContent>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No stage history.</p>
        ) : (
          <ol className="relative border-l border-border ml-2 space-y-4">
            {history.map((entry) => (
              <li key={entry.id} className="ml-4">
                <div className="absolute w-3 h-3 bg-primary rounded-full -left-1.5 border border-background" />
                <div className="flex items-center gap-2 text-sm font-medium">
                  {entry.fromStage ? (
                    <>
                      <span>{label(entry.fromStage)}</span>
                      <ArrowRight className="h-3 w-3" />
                    </>
                  ) : null}
                  <span>{label(entry.toStage)}</span>
                </div>
                {entry.note && (
                  <p className="text-xs text-muted-foreground mt-0.5">{entry.note}</p>
                )}
                <p className="text-xs text-muted-foreground mt-0.5">
                  {new Date(entry.changedAt).toLocaleString()}
                </p>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
