import { prisma } from "@/lib/prisma";
import { UploadForm } from "@/components/candidates/upload-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default async function CandidatesPage({
  searchParams,
}: {
  searchParams: Promise<{ jobId?: string }>;
}) {
  const { jobId } = await searchParams;

  const jobs = await prisma.job.findMany({
    where: { status: "OPEN" },
    orderBy: { createdAt: "desc" },
    select: { id: true, title: true },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Add Candidate</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Upload a resume to create a candidate profile with AI scoring.
        </p>
      </div>

      {jobs.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center">
            <p className="text-muted-foreground">
              No open jobs found. Create a job first to add candidates.
            </p>
          </CardContent>
        </Card>
      ) : (
        <UploadForm jobs={jobs} defaultJobId={jobId} />
      )}
    </div>
  );
}
