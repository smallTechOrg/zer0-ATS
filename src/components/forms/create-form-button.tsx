"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

interface CreateFormButtonProps {
  jobId: string;
}

export function CreateFormButton({ jobId }: CreateFormButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleCreate() {
    setLoading(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}/form`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok && res.status !== 409) {
        toast.error(json.error?.message ?? "Failed to create form");
        return;
      }
      toast.success("Screening form created");
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button onClick={handleCreate} disabled={loading}>
      {loading ? "Creating..." : "Create Screening Form"}
    </Button>
  );
}
