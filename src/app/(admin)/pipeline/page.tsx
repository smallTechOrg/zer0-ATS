import { prisma } from "@/lib/prisma";
import KanbanBoard, { type KanbanApplication } from "@/components/pipeline/kanban";

export const dynamic = "force-dynamic";

export default async function PipelinePage() {
  const rawApplications = await prisma.application.findMany({
    where: { job: { status: "OPEN" } },
    include: {
      candidate: { select: { id: true, firstName: true, lastName: true, email: true } },
      job: { select: { id: true, title: true } },
      score: { select: { total: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  // Cast the Prisma string fields to the typed PipelineStage union
  const applications: KanbanApplication[] = rawApplications.map((app) => ({
    id: app.id,
    stage: app.stage as KanbanApplication["stage"],
    candidate: app.candidate,
    job: app.job,
    score: app.score ? { total: app.score.total } : null,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Pipeline</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Drag candidates between stages across all open jobs.
        </p>
      </div>

      <KanbanBoard applications={applications} />
    </div>
  );
}
