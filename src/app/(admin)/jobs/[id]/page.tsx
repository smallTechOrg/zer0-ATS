import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { JobStatusBadge } from "@/components/jobs/job-status-badge";
import { Plus, Settings2, FileText } from "lucide-react";

interface PageProps {
  params: Promise<{ id: string }>;
}

const STAGE_COLORS: Record<string, string> = {
  APPLIED: "bg-blue-100 text-blue-800",
  SCREENING: "bg-yellow-100 text-yellow-800",
  SHORTLISTED: "bg-purple-100 text-purple-800",
  INTERVIEW_SCHEDULED: "bg-orange-100 text-orange-800",
  HIRED: "bg-green-100 text-green-800",
  REJECTED: "bg-red-100 text-red-800",
};

export default async function JobDetailPage({ params }: PageProps) {
  const { id } = await params;

  const job = await prisma.job.findUnique({
    where: { id },
    include: {
      scoringCriteria: true,
      applications: {
        include: {
          candidate: { include: { profile: true } },
          score: true,
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!job) {
    notFound();
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold">{job.title}</h1>
            <JobStatusBadge status={job.status} />
          </div>
          <p className="text-muted-foreground text-sm mt-1">
            {job.applications.length} application{job.applications.length !== 1 ? "s" : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <Link href={`/jobs/${id}/scoring`}>
            <Button variant="outline" size="sm">
              <Settings2 className="h-4 w-4 mr-2" />
              Scoring Criteria
            </Button>
          </Link>
          <Link href={`/jobs/${id}/form`}>
            <Button variant="outline" size="sm">
              <FileText className="h-4 w-4 mr-2" />
              Screening Form
            </Button>
          </Link>
          <Link href={`/candidates?jobId=${id}`}>
            <Button size="sm">
              <Plus className="h-4 w-4 mr-2" />
              Add Candidate
            </Button>
          </Link>
        </div>
      </div>

      {/* Description */}
      {job.description && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Job Description</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm whitespace-pre-wrap text-muted-foreground">{job.description}</p>
          </CardContent>
        </Card>
      )}

      {/* Applications table */}
      <Card>
        <CardHeader>
          <CardTitle>Candidates</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead>AI Score</TableHead>
                <TableHead>Applied</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {job.applications.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                    No candidates yet.{" "}
                    <Link href={`/candidates?jobId=${id}`} className="underline">
                      Add the first candidate.
                    </Link>
                  </TableCell>
                </TableRow>
              ) : (
                job.applications.map((app) => (
                  <TableRow key={app.id}>
                    <TableCell className="font-medium">
                      <Link href={`/candidates/${app.candidateId}`} className="hover:underline">
                        {app.candidate.firstName} {app.candidate.lastName}
                      </Link>
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm">
                      {app.candidate.email}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${
                          STAGE_COLORS[app.stage] ?? "bg-gray-100 text-gray-800"
                        }`}
                      >
                        {app.stage.replace(/_/g, " ")}
                      </span>
                    </TableCell>
                    <TableCell>
                      {app.score ? (
                        <span className="font-semibold">{Math.round(app.score.total)}</span>
                      ) : (
                        <span className="text-muted-foreground text-sm">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground text-sm">
                      {new Date(app.createdAt).toLocaleDateString()}
                    </TableCell>
                    <TableCell>
                      <Link href={`/applications/${app.id}`}>
                        <Button variant="ghost" size="sm">View</Button>
                      </Link>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
