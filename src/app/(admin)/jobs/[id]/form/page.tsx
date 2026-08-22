import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormBuilder } from "@/components/forms/form-builder";
import { CreateFormButton } from "@/components/forms/create-form-button";
import { ArrowLeft } from "lucide-react";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function JobFormBuilderPage({ params }: PageProps) {
  const { id } = await params;

  const job = await prisma.job.findUnique({
    where: { id },
    include: {
      screeningForm: {
        include: {
          questions: { orderBy: { order: "asc" } },
        },
      },
    },
  });

  if (!job) notFound();

  const form = job.screeningForm;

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

      {!form ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">No Screening Form Yet</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Create a screening form to collect additional information from candidates. The form link
              will be included in the Application Received email automatically.
            </p>
            <CreateFormButton jobId={id} />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{form.title}</CardTitle>
              {form.description && (
                <p className="text-sm text-muted-foreground">{form.description}</p>
              )}
            </CardHeader>
            <CardContent>
              <div className="text-sm">
                <span className="text-muted-foreground">Status: </span>
                <span className={form.isActive ? "text-green-600 font-medium" : "text-muted-foreground"}>
                  {form.isActive ? "Active" : "Inactive"}
                </span>
              </div>
              <div className="text-xs text-muted-foreground mt-1">
                Form ID: <code className="bg-muted px-1 rounded">{form.id}</code>
              </div>
            </CardContent>
          </Card>

          <FormBuilder
            formId={form.id}
            initialQuestions={form.questions.map((q) => ({
              id: q.id,
              text: q.text,
              required: q.required,
              order: q.order,
            }))}
          />
        </div>
      )}
    </div>
  );
}
