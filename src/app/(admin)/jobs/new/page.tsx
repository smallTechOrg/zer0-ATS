"use client";

import { useState } from "react";
import { JobForm } from "@/components/jobs/job-form";
import { Card, CardContent } from "@/components/ui/card";
import { Construction } from "lucide-react";
import { cn } from "@/lib/utils";

type Tab = "blank" | "drive";

export default function NewJobPage() {
  const [tab, setTab] = useState<Tab>("blank");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Create New Job</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Add a new position to start receiving applications.
        </p>
      </div>

      <div className="flex gap-1 border-b" role="tablist">
        <TabButton active={tab === "blank"} onClick={() => setTab("blank")}>
          Blank job
        </TabButton>
        <TabButton active={tab === "drive"} onClick={() => setTab("drive")}>
          From Drive
        </TabButton>
      </div>

      {tab === "blank" ? (
        <JobForm />
      ) : (
        <Card className="max-w-2xl">
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <Construction className="h-6 w-6 text-muted-foreground" />
            <p className="text-sm font-bold">Create job from Drive</p>
            <p className="text-xs text-muted-foreground">Available in Phase 5</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors",
        active
          ? "border-primary text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}
