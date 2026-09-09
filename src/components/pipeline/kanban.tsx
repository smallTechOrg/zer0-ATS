"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScoreBadge } from "@/components/applications/stage-badge";
import { cn } from "@/lib/utils";
import { PIPELINE_STAGES, STAGE_LABELS, type PipelineStage, type Priority } from "@/types/prisma-json";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface KanbanApplication {
  id: string;
  stage: PipelineStage;
  candidate: { id: string; firstName: string; lastName: string; priority: Priority | null };
  job: { id: string; title: string };
  score: { total: number } | null;
  /** From aggregateFeedback(feedbacks).averageRating; null when no feedback. */
  averageRating: number | null;
  feedbackCount: number;
}

/** Matrix from src/lib/pipeline/transitions.ts, passed in by the server page (that module imports Prisma). */
export type TransitionMatrix = Record<PipelineStage, PipelineStage[]>;

export interface KanbanJobOption {
  id: string;
  title: string;
}

interface StageResponse {
  data?: {
    application?: unknown;
    email?: { type: string; status: "SENT" | "FAILED" | "SKIPPED"; error?: string } | null;
  };
  error?: { message?: string };
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PRIORITY_DOT: Record<Priority, string> = {
  HIGH: "bg-red-500",
  MEDIUM: "bg-amber-500",
  LOW: "bg-gray-400",
};

const COLUMN_BG: Partial<Record<PipelineStage, string>> = {
  HIRED: "bg-green-50/60",
  REJECTED: "bg-red-50/60",
};

// ─── Card ─────────────────────────────────────────────────────────────────────

function ApplicationCard({
  application,
  isDragOverlay = false,
}: {
  application: KanbanApplication;
  isDragOverlay?: boolean;
}) {
  const fullName = `${application.candidate.firstName} ${application.candidate.lastName}`.trim();
  const priority = application.candidate.priority;

  return (
    <div
      className={cn(
        "bg-white border rounded-lg p-3 shadow-sm space-y-1",
        isDragOverlay ? "rotate-2 opacity-95 cursor-grabbing" : "cursor-grab",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="font-semibold text-sm leading-snug">{fullName || "Unnamed candidate"}</p>
        {priority ? (
          <span
            className={cn("mt-1 h-2.5 w-2.5 shrink-0 rounded-full", PRIORITY_DOT[priority])}
            title={`Priority: ${priority.charAt(0) + priority.slice(1).toLowerCase()}`}
            aria-label={`Priority ${priority.toLowerCase()}`}
          />
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{application.job.title}</p>
      <div className="flex items-center gap-2 pt-0.5">
        {application.score ? (
          <ScoreBadge total={application.score.total} />
        ) : (
          <Badge variant="outline" className="text-xs px-1.5 py-0 text-muted-foreground">
            No score
          </Badge>
        )}
        {application.averageRating !== null ? (
          <span
            className="text-xs text-muted-foreground"
            title={`Average interview rating across ${application.feedbackCount} feedback${application.feedbackCount === 1 ? "" : "s"}`}
          >
            Avg rating {application.averageRating.toFixed(1)}/4
          </span>
        ) : null}
      </div>
    </div>
  );
}

// ─── Draggable card wrapper ───────────────────────────────────────────────────

function DraggableCard({ application, disabled }: { application: KanbanApplication; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: application.id,
    disabled,
  });

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      style={{ opacity: isDragging ? 0.35 : 1 }}
      className={disabled ? "cursor-default" : undefined}
    >
      <ApplicationCard application={application} />
    </div>
  );
}

// ─── Droppable column ─────────────────────────────────────────────────────────

function DroppableColumn({
  stage,
  applications,
  activeStage,
  busy,
  matrix,
}: {
  stage: PipelineStage;
  applications: KanbanApplication[];
  matrix: TransitionMatrix;
  /** Stage of the card currently being dragged, or null when idle. */
  activeStage: PipelineStage | null;
  busy: boolean;
}) {
  const dragging = activeStage !== null;
  const allowed = dragging ? matrix[activeStage].includes(stage) : true;
  const { setNodeRef, isOver } = useDroppable({
    id: stage,
    disabled: dragging && !allowed,
  });

  return (
    <div
      className={cn(
        "flex flex-col w-60 shrink-0 transition-opacity",
        dragging && !allowed && "opacity-40",
      )}
      data-stage={stage}
      aria-disabled={dragging && !allowed}
    >
      <div className="flex items-center justify-between mb-2 px-1">
        <span className="font-semibold text-sm">{STAGE_LABELS[stage]}</span>
        <Badge variant="secondary" className="text-xs px-1.5 py-0">
          {applications.length}
        </Badge>
      </div>

      <div
        ref={setNodeRef}
        className={cn(
          "flex flex-col gap-2 rounded-lg p-2 min-h-[400px] transition-all",
          COLUMN_BG[stage] ?? "bg-slate-50",
          isOver && allowed && "ring-2 ring-primary ring-inset",
        )}
      >
        {applications.map((app) => (
          <DraggableCard key={app.id} application={app} disabled={busy || matrix[app.stage].length === 0} />
        ))}
        {applications.length === 0 && (
          <p className="text-xs text-muted-foreground text-center mt-4">
            {dragging && allowed ? "Drop here" : "No candidates"}
          </p>
        )}
      </div>
    </div>
  );
}

// ─── Board ────────────────────────────────────────────────────────────────────

/** Local datetime-local value → ISO string; null when empty/invalid. */
function localToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function defaultInterviewLocal(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(11, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function KanbanBoard({
  applications: initialApplications,
  jobs,
  selectedJobId,
  allowedTransitions,
}: {
  applications: KanbanApplication[];
  jobs: KanbanJobOption[];
  allowedTransitions: TransitionMatrix;
  /** "" = all jobs. */
  selectedJobId: string;
}) {
  const router = useRouter();
  const [applications, setApplications] = useState<KanbanApplication[]>(initialApplications);
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [interviewDialog, setInterviewDialog] = useState<{ app: KanbanApplication; value: string } | null>(null);

  async function handleSync() {
    if (!selectedJobId || syncing) return;
    setSyncing(true);
    try {
      const res = await fetch(`/api/jobs/${selectedJobId}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: false }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
      const r = json.data.report as { pulledCreated: number; pulledUpdated: number; pushed: number; conflicts: number; errors: unknown[] };
      const parts = [
        r.pulledCreated || r.pulledUpdated ? `${r.pulledCreated + r.pulledUpdated} pulled` : null,
        r.pushed ? `${r.pushed} pushed` : null,
        r.conflicts ? `${r.conflicts} conflicts` : null,
      ].filter(Boolean);
      if (r.errors.length > 0) {
        toast.error(`Sync finished with errors — ${parts.join(", ") || "no changes"}`);
      } else {
        toast.success(parts.length ? `Sync complete — ${parts.join(", ")}` : "Sync complete — no changes");
      }
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const activeApplication = activeId ? applications.find((a) => a.id === activeId) ?? null : null;

  const byStage = useMemo(() => {
    const map = new Map<PipelineStage, KanbanApplication[]>();
    for (const s of PIPELINE_STAGES) map.set(s, []);
    for (const a of applications) map.get(a.stage)?.push(a);
    return map;
  }, [applications]);

  function handleJobChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const value = e.target.value;
    router.push(value ? `/pipeline?jobId=${encodeURIComponent(value)}` : "/pipeline");
  }

  async function transition(app: KanbanApplication, targetStage: PipelineStage, interviewAt?: string) {
    const prev = applications;
    setBusy(true);
    setApplications((apps) => apps.map((a) => (a.id === app.id ? { ...a, stage: targetStage } : a)));

    try {
      const res = await fetch(`/api/applications/${app.id}/stage`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(interviewAt ? { stage: targetStage, interviewAt } : { stage: targetStage }),
      });
      const body = (await res.json().catch(() => ({}))) as StageResponse;
      if (!res.ok) {
        throw new Error(body.error?.message ?? `Server error ${res.status}`);
      }

      const name = `${app.candidate.firstName} ${app.candidate.lastName}`.trim();
      if (targetStage === "SHORTLISTED") {
        const email = body.data?.email;
        const status = email?.status ?? "SKIPPED";
        const message = `Shortlist email ${status.toLowerCase()}`;
        if (status === "SENT") {
          toast.success(message, { description: name });
        } else {
          toast.warning(message, { description: email?.error ?? name });
        }
      } else {
        toast.success(`${name} moved to ${STAGE_LABELS[targetStage]}`);
      }
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to update stage — please try again.");
      setApplications(prev);
    } finally {
      setBusy(false);
    }
  }

  function handleDragStart(event: DragStartEvent) {
    setActiveId(event.active.id);
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setActiveId(null);
    if (!over) return;

    const app = applications.find((a) => a.id === active.id);
    if (!app) return;
    const targetStage = over.id as PipelineStage;
    if (app.stage === targetStage) return;

    if (!allowedTransitions[app.stage].includes(targetStage)) {
      toast.error(`Cannot move from ${STAGE_LABELS[app.stage]} to ${STAGE_LABELS[targetStage]}`);
      return;
    }

    if (targetStage === "INTERVIEW_SCHEDULED") {
      setInterviewDialog({ app, value: defaultInterviewLocal() });
      return;
    }

    void transition(app, targetStage);
  }

  function confirmInterview() {
    if (!interviewDialog) return;
    const iso = localToIso(interviewDialog.value);
    if (!iso) {
      toast.error("Choose a valid interview date and time.");
      return;
    }
    const { app } = interviewDialog;
    setInterviewDialog(null);
    void transition(app, "INTERVIEW_SCHEDULED", iso);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Label htmlFor="pipeline-job-filter" className="text-sm">
          Job
        </Label>
        <select
          id="pipeline-job-filter"
          value={selectedJobId}
          onChange={handleJobChange}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="">All jobs</option>
          {jobs.map((j) => (
            <option key={j.id} value={j.id}>
              {j.title}
            </option>
          ))}
        </select>
        {selectedJobId ? (
          <Button type="button" variant="outline" size="sm" onClick={handleSync} disabled={syncing}>
            {syncing ? "Syncing…" : "Sync with Drive"}
          </Button>
        ) : null}
        <span className="text-xs text-muted-foreground ml-auto">
          {applications.length} application{applications.length === 1 ? "" : "s"}
        </span>
      </div>

      {applications.length === 0 ? (
        <p className="text-sm text-muted-foreground border rounded-lg p-6 text-center">
          No applications for open jobs yet. Add candidates from a job page.
        </p>
      ) : null}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <div className="flex gap-4 overflow-x-auto pb-4">
          {PIPELINE_STAGES.map((stage) => (
            <DroppableColumn
              key={stage}
              stage={stage}
              applications={byStage.get(stage) ?? []}
              activeStage={activeApplication?.stage ?? null}
              busy={busy}
              matrix={allowedTransitions}
            />
          ))}
        </div>

        <DragOverlay>
          {activeApplication ? <ApplicationCard application={activeApplication} isDragOverlay /> : null}
        </DragOverlay>
      </DndContext>

      <Dialog
        open={interviewDialog !== null}
        onOpenChange={(open) => {
          if (!open) setInterviewDialog(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule interview</DialogTitle>
            <DialogDescription>
              {interviewDialog
                ? `Set the interview date and time for ${interviewDialog.app.candidate.firstName} ${interviewDialog.app.candidate.lastName} — ${interviewDialog.app.job.title}.`
                : null}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="interview-at">Interview date and time</Label>
            <Input
              id="interview-at"
              type="datetime-local"
              value={interviewDialog?.value ?? ""}
              onChange={(e) =>
                setInterviewDialog((d) => (d ? { ...d, value: e.target.value } : d))
              }
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setInterviewDialog(null)}>
              Cancel
            </Button>
            <Button type="button" onClick={confirmInterview} disabled={!interviewDialog?.value}>
              Schedule and move
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
