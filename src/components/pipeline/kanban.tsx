"use client";

import { useState } from "react";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  useDraggable,
  useDroppable,
  type DragStartEvent,
  type DragEndEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import type { PipelineStage } from "@/types/prisma-json";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface KanbanApplication {
  id: string;
  stage: PipelineStage;
  candidate: { id: string; firstName: string; lastName: string; email: string };
  job: { id: string; title: string };
  score: { total: number } | null;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const STAGES: PipelineStage[] = [
  "APPLIED",
  "SCREENING",
  "SHORTLISTED",
  "INTERVIEW_SCHEDULED",
  "HIRED",
  "REJECTED",
];

const STAGE_LABELS: Record<PipelineStage, string> = {
  APPLIED: "Applied",
  SCREENING: "Screening",
  SHORTLISTED: "Shortlisted",
  INTERVIEW_SCHEDULED: "Interview Scheduled",
  HIRED: "Hired",
  REJECTED: "Rejected",
};

const TERMINAL_STAGES = new Set<PipelineStage>(["HIRED", "REJECTED"]);

const ALLOWED_TRANSITIONS: Record<PipelineStage, PipelineStage[]> = {
  APPLIED: ["SCREENING", "SHORTLISTED", "REJECTED"],
  SCREENING: ["SHORTLISTED", "REJECTED"],
  SHORTLISTED: ["INTERVIEW_SCHEDULED", "REJECTED"],
  INTERVIEW_SCHEDULED: ["HIRED", "REJECTED"],
  HIRED: [],
  REJECTED: [],
};

// ─── Stage badge colour helper ────────────────────────────────────────────────

function stageBadgeClass(stage: PipelineStage): string {
  switch (stage) {
    case "APPLIED":
      return "bg-blue-100 text-blue-800 border-blue-200";
    case "SCREENING":
      return "bg-yellow-100 text-yellow-800 border-yellow-200";
    case "SHORTLISTED":
      return "bg-purple-100 text-purple-800 border-purple-200";
    case "INTERVIEW_SCHEDULED":
      return "bg-orange-100 text-orange-800 border-orange-200";
    case "HIRED":
      return "bg-green-100 text-green-800 border-green-200";
    case "REJECTED":
      return "bg-red-100 text-red-800 border-red-200";
  }
}

// ─── Card ─────────────────────────────────────────────────────────────────────

function ApplicationCard({
  application,
  isDragOverlay = false,
}: {
  application: KanbanApplication;
  isDragOverlay?: boolean;
}) {
  const fullName = `${application.candidate.firstName} ${application.candidate.lastName}`;

  return (
    <div
      className={[
        "bg-white border rounded-lg p-3 shadow-sm space-y-1",
        isDragOverlay ? "rotate-2 opacity-95 cursor-grabbing" : "cursor-grab",
      ].join(" ")}
    >
      <p className="font-semibold text-sm leading-snug">{fullName}</p>
      <p className="text-xs text-muted-foreground">{application.job.title}</p>
      <div className="flex items-center gap-2 pt-0.5">
        {application.score !== null ? (
          <Badge variant="outline" className="text-xs px-1.5 py-0">
            Score: {application.score.total}
          </Badge>
        ) : (
          <Badge variant="outline" className="text-xs px-1.5 py-0 text-muted-foreground">
            No score
          </Badge>
        )}
        <Badge
          variant="outline"
          className={`text-xs px-1.5 py-0 ${stageBadgeClass(application.stage)}`}
        >
          {STAGE_LABELS[application.stage]}
        </Badge>
      </div>
    </div>
  );
}

// ─── Draggable card wrapper ───────────────────────────────────────────────────

function DraggableCard({ application }: { application: KanbanApplication }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: application.id,
  });

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      style={{ opacity: isDragging ? 0.35 : 1 }}
    >
      <ApplicationCard application={application} />
    </div>
  );
}

// ─── Droppable column ─────────────────────────────────────────────────────────

function DroppableColumn({
  stage,
  applications,
}: {
  stage: PipelineStage;
  applications: KanbanApplication[];
}) {
  const isTerminal = TERMINAL_STAGES.has(stage);
  const { setNodeRef, isOver } = useDroppable({
    id: stage,
    disabled: isTerminal,
  });

  const terminalBg = isTerminal
    ? stage === "HIRED"
      ? "bg-green-50/60"
      : "bg-red-50/60"
    : "bg-slate-50";

  const overRing = isOver && !isTerminal ? "ring-2 ring-primary ring-inset" : "";

  return (
    <div className="flex flex-col w-60 shrink-0">
      {/* Column header */}
      <div className="flex items-center justify-between mb-2 px-1">
        <span className="font-semibold text-sm">{STAGE_LABELS[stage]}</span>
        <Badge variant="secondary" className="text-xs px-1.5 py-0">
          {applications.length}
        </Badge>
      </div>

      {/* Card list */}
      <div
        ref={setNodeRef}
        className={[
          "flex flex-col gap-2 rounded-lg p-2 min-h-[400px] transition-all",
          terminalBg,
          overRing,
        ].join(" ")}
      >
        {applications.map((app) => (
          <DraggableCard key={app.id} application={app} />
        ))}
        {applications.length === 0 && (
          <p className="text-xs text-muted-foreground text-center mt-4">
            {isTerminal ? "None yet" : "Drop cards here"}
          </p>
        )}
      </div>
    </div>
  );
}

// ─── Board ────────────────────────────────────────────────────────────────────

export default function KanbanBoard({
  applications: initialApplications,
}: {
  applications: KanbanApplication[];
}) {
  const [applications, setApplications] =
    useState<KanbanApplication[]>(initialApplications);
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);

  const activeApplication = activeId
    ? applications.find((a) => a.id === activeId) ?? null
    : null;

  // Group by stage
  const byStage = (stage: PipelineStage) =>
    applications.filter((a) => a.stage === stage);

  function handleDragStart(event: DragStartEvent) {
    setActiveId(event.active.id);
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setActiveId(null);

    if (!over) return;

    const appId = active.id as string;
    const targetStage = over.id as PipelineStage;

    const app = applications.find((a) => a.id === appId);
    if (!app) return;

    const fromStage = app.stage;
    if (fromStage === targetStage) return;

    // Validate transition
    const allowed = ALLOWED_TRANSITIONS[fromStage];
    if (!allowed.includes(targetStage)) {
      toast.error(
        `Cannot move from ${STAGE_LABELS[fromStage]} to ${STAGE_LABELS[targetStage]}`
      );
      return;
    }

    // Optimistic update
    const prev = applications;
    setApplications((apps) =>
      apps.map((a) => (a.id === appId ? { ...a, stage: targetStage } : a))
    );

    try {
      const res = await fetch(`/api/applications/${appId}/stage`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: targetStage }),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(
          data?.error?.message ?? `Server error ${res.status}`
        );
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to update stage — please try again."
      );
      setApplications(prev);
    }
  }

  return (
    <DndContext
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div className="flex gap-4 overflow-x-auto pb-4">
        {STAGES.map((stage) => (
          <DroppableColumn
            key={stage}
            stage={stage}
            applications={byStage(stage)}
          />
        ))}
      </div>

      <DragOverlay>
        {activeApplication ? (
          <ApplicationCard application={activeApplication} isDragOverlay />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
