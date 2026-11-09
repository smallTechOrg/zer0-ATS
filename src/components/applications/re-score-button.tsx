"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ReScoreButtonProps {
  applicationId: string;
  /** Disabled with a hint when the candidate has no parsed profile yet. */
  hasProfile: boolean;
}

/** Re-runs AI scoring via `POST /api/applications/[id]/rescore` and refreshes the page. */
export function ReScoreButton({ applicationId, hasProfile }: ReScoreButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function rescore() {
    setPending(true);
    try {
      const res = await fetch(`/api/applications/${applicationId}/rescore`, { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error?.message ?? "Re-score failed");
        return;
      }
      const total = json.data?.score?.total as number | undefined;
      toast.success(
        typeof total === "number" ? `Re-scored — new total ${Math.round(total)}` : "Re-scored",
        { description: "Pushed to the sheet's AI Score column at the next sync" }
      );
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setPending(false);
    }
  }

  return (
    <Button
      size="sm"
      variant="outline"
      onClick={rescore}
      disabled={pending || !hasProfile}
      title={hasProfile ? "Run AI scoring again" : "Upload and parse a resume first"}
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
      {pending ? "Re-scoring…" : "Re-score"}
    </Button>
  );
}

export default ReScoreButton;
