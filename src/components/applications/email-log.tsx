import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Mail } from "lucide-react";
import { EMAIL_TYPE_LABELS, type EmailType } from "@/types/prisma-json";

interface EmailLogEntry {
  id: string;
  type: string;
  subject: string;
  status: string;
  errorMessage?: string | null;
  sentAt: Date | string;
}

interface EmailLogProps {
  logs: EmailLogEntry[];
}

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  SENT: "default",
  PENDING: "secondary",
  FAILED: "destructive",
};

export function EmailLog({ logs }: EmailLogProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <Mail className="h-4 w-4" />
          Email Log
        </CardTitle>
      </CardHeader>
      <CardContent>
        {logs.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No emails sent yet. Use the Email actions card to send one.
          </p>
        ) : (
          <div className="space-y-3">
            {logs.map((log) => (
              <div key={log.id} className="border rounded-md p-3 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">
                    {EMAIL_TYPE_LABELS[log.type as EmailType] ?? log.type}
                  </span>
                  <Badge variant={STATUS_VARIANT[log.status] ?? "outline"}>
                    {log.status}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">{log.subject}</p>
                <p className="text-xs text-muted-foreground">
                  {new Date(log.sentAt).toLocaleString()}
                </p>
                {log.errorMessage && (
                  <p className="text-xs text-destructive">{log.errorMessage}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
