import { prisma } from "@/lib/prisma";
import { ALLOWED_TRANSITIONS } from "@/lib/pipeline/transitions";
import { aggregateFeedback } from "@/lib/pipeline/feedback-aggregate";
import KanbanBoard, { type KanbanApplication, type KanbanJobOption } from "@/components/pipeline/kanban";
import { PRIORITIES, type Priority } from "@/types/prisma-json";

export const dynamic = "force-dynamic";

function asPriority(value: string | null): Priority | null {
  return value && (PRIORITIES as readonly string[]).includes(value) ? (value as Priority) : null;
}

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<{ jobId?: string | string[] }>;
}) {
  const raw = await searchParams;
  const params = { jobId: Array.isArray(raw.jobId) ? raw.jobId[0] : raw.jobId };
  const jobs: KanbanJobOption[] = await prisma.job.findMany({
    where: { status: "OPEN" },
    select: { id: true, title: true },
    orderBy: { title: "asc" },
  });

  // Ignore a jobId that is not an open job (stale link) — fall back to all jobs.
  const selectedJobId = params.jobId && jobs.some((j) => j.id === params.jobId) ? params.jobId : "";

  const rawApplications = await prisma.application.findMany({
    where: selectedJobId ? { jobId: selectedJobId } : { job: { status: "OPEN" } },
    include: {
      candidate: { select: { id: true, firstName: true, lastName: true, priority: true } },
      job: { select: { id: true, title: true } },
      score: { select: { total: true } },
      feedbacks: { select: { rating: true, criteriaScores: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  const applications: KanbanApplication[] = rawApplications.map((app) => {
    const summary = aggregateFeedback(app.feedbacks);
    return {
      id: app.id,
      stage: app.stage as KanbanApplication["stage"],
      candidate: { ...app.candidate, priority: asPriority(app.candidate.priority) },
      job: app.job,
      score: app.score ? { total: app.score.total } : null,
      averageRating: summary.averageRating,
      feedbackCount: summary.count,
    };
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Pipeline</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Drag candidates between stages. Only the moves the process allows are highlighted while dragging.
        </p>
      </div>

      <KanbanBoard
        applications={applications}
        jobs={jobs}
        selectedJobId={selectedJobId}
        allowedTransitions={ALLOWED_TRANSITIONS}
      />
    </div>
  );
}
