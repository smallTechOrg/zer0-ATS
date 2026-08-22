import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function JobFormBuilderPage({ params }: PageProps) {
  const { id } = await params;

  const job = await prisma.job.findUnique({ where: { id }, select: { id: true, title: true } });
  if (!job) notFound();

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
        <h1 className="text-2xl font-bold">Screening Form Builder</h1>
        <p className="text-muted-foreground text-sm mt-1">Job: {job.title}</p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Coming in Phase 2</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            The screening form builder — where you can add custom questions that candidates
            will answer via a public link — will be available in Phase 2.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
