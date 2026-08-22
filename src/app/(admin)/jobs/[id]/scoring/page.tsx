import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { Separator } from "@/components/ui/separator";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function JobScoringPage({ params }: PageProps) {
  const { id } = await params;

  const job = await prisma.job.findUnique({
    where: { id },
    select: { id: true, title: true },
  });
  if (!job) notFound();

  const criteria = await prisma.scoringCriteria.findUnique({ where: { jobId: id } });

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link href={`/jobs/${id}`}>
          <Button variant="ghost" size="sm">
            <ArrowLeft className="h-4 w-4 mr-1" />
            Back to {job.title}
          </Button>
        </Link>
      </div>
      <div>
        <h1 className="text-2xl font-bold">Scoring Criteria</h1>
        <p className="text-muted-foreground text-sm mt-1">Job: {job.title}</p>
      </div>

      {criteria && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Current Weights</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Skills</span>
              <span className="font-medium">{(criteria.skillsWeight * 100).toFixed(0)}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Experience</span>
              <span className="font-medium">{(criteria.experienceWeight * 100).toFixed(0)}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Education</span>
              <span className="font-medium">{(criteria.educationWeight * 100).toFixed(0)}%</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Relevance</span>
              <span className="font-medium">{(criteria.relevanceWeight * 100).toFixed(0)}%</span>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Full Editor Coming in Phase 2</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            The interactive scoring criteria editor — where you can adjust weights, set required
            and preferred skills, and configure minimum experience and education levels — will be
            available in Phase 2 (see the API at PUT /api/jobs/{id}/scoring which is already live).
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
