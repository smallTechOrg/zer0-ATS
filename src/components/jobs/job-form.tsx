"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface JobFormProps {
  jobId?: string;
  defaultValues?: {
    title?: string;
    description?: string | null;
    screeningFormUrl?: string | null;
    calendlyUrl?: string | null;
    assignmentText?: string | null;
  };
}

export function JobForm({ jobId, defaultValues }: JobFormProps) {
  const router = useRouter();
  const [title, setTitle] = useState(defaultValues?.title ?? "");
  const [description, setDescription] = useState(defaultValues?.description ?? "");
  const [screeningFormUrl, setScreeningFormUrl] = useState(defaultValues?.screeningFormUrl ?? "");
  const [calendlyUrl, setCalendlyUrl] = useState(defaultValues?.calendlyUrl ?? "");
  const [assignmentText, setAssignmentText] = useState(defaultValues?.assignmentText ?? "");
  const [loading, setLoading] = useState(false);

  const isEdit = Boolean(jobId);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      toast.error("Title is required");
      return;
    }

    setLoading(true);
    try {
      const url = isEdit ? `/api/jobs/${jobId}` : "/api/jobs";
      const method = isEdit ? "PUT" : "POST";
      const body: Record<string, string | null | undefined> = {
        title: title.trim(),
        description: description.trim() || (isEdit ? null : undefined),
        screeningFormUrl: screeningFormUrl.trim() || (isEdit ? null : undefined),
        calendlyUrl: calendlyUrl.trim() || (isEdit ? null : undefined),
        assignmentText: assignmentText.trim() || (isEdit ? null : undefined),
      };
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error?.message ?? "Failed to save job");
        return;
      }
      toast.success(isEdit ? "Job updated" : "Job created");
      // POST /api/jobs returns { data: { job, driveLink } }; PUT returns { data: Job }.
      const newId: string | undefined = isEdit ? jobId : (json.data?.job?.id ?? json.data?.id);
      router.push(newId ? `/jobs/${newId}` : "/jobs");
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>{isEdit ? "Edit Job" : "Create New Job"}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="title">Job Title *</Label>
            <Input
              id="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Senior Software Engineer"
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="description">Job Description</Label>
            <Textarea
              id="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe the role, responsibilities, and requirements..."
              rows={8}
            />
            <p className="text-xs text-muted-foreground">
              Used verbatim in AI relevance scoring. Be descriptive.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="screeningFormUrl">Screening form URL</Label>
            <Input
              id="screeningFormUrl"
              type="url"
              value={screeningFormUrl}
              onChange={(e) => setScreeningFormUrl(e.target.value)}
              placeholder="https://forms.gle/..."
            />
            <p className="text-xs text-muted-foreground">
              Google Form link sent to candidates in the screening email. Can be set later.
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="calendlyUrl">Calendly URL</Label>
            <Input
              id="calendlyUrl"
              type="url"
              value={calendlyUrl}
              onChange={(e) => setCalendlyUrl(e.target.value)}
              placeholder="https://calendly.com/... (leave empty to use the org default)"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="assignmentText">Assignment text</Label>
            <Textarea
              id="assignmentText"
              value={assignmentText}
              onChange={(e) => setAssignmentText(e.target.value)}
              placeholder="Paste the live MVP assignment paragraph"
              rows={5}
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={loading}>
              {loading ? "Saving..." : isEdit ? "Update Job" : "Create Job"}
            </Button>
            <Button type="button" variant="outline" onClick={() => router.back()}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
