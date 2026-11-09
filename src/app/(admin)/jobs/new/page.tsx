"use client";

import { useState } from "react";
import { JobForm } from "@/components/jobs/job-form";
import { CreateJobFromDrive } from "@/components/jobs/create-from-drive";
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

      {tab === "blank" ? <JobForm /> : <CreateJobFromDrive />}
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
