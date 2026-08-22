import { Badge } from "@/components/ui/badge";
import type { JobStatus } from "@/types/prisma-json";

const STATUS_CONFIG: Record<JobStatus, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  OPEN: { label: "Open", variant: "default" },
  CLOSED: { label: "Closed", variant: "secondary" },
  ARCHIVED: { label: "Archived", variant: "outline" },
};

export function JobStatusBadge({ status }: { status: string }) {
  const config = STATUS_CONFIG[status as JobStatus] ?? { label: status, variant: "outline" as const };
  return <Badge variant={config.variant}>{config.label}</Badge>;
}
