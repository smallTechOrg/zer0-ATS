"use client";

import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Upload } from "lucide-react";

interface Job {
  id: string;
  title: string;
}

interface UploadFormProps {
  jobs: Job[];
  defaultJobId?: string;
}

export function UploadForm({ jobs, defaultJobId }: UploadFormProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    linkedinUrl: "",
    githubUrl: "",
    location: "",
    jobId: defaultJobId ?? (jobs[0]?.id ?? ""),
  });

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(file.type)) {
      toast.error("Only PDF and DOCX files are accepted");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error("File must be under 10 MB");
      return;
    }
    setSelectedFile(file);
  }

  function handleChange(field: string, value: string) {
    setFormData((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    if (!selectedFile) {
      toast.error("Please select a resume file");
      return;
    }
    if (!formData.jobId) {
      toast.error("Please select a job");
      return;
    }
    if (!formData.firstName || !formData.lastName || !formData.email) {
      toast.error("First name, last name, and email are required");
      return;
    }

    setLoading(true);
    try {
      const fd = new FormData();
      fd.append("resume", selectedFile);
      fd.append("jobId", formData.jobId);
      fd.append("firstName", formData.firstName);
      fd.append("lastName", formData.lastName);
      fd.append("email", formData.email);
      if (formData.phone) fd.append("phone", formData.phone);
      if (formData.linkedinUrl) fd.append("linkedinUrl", formData.linkedinUrl);
      if (formData.githubUrl) fd.append("githubUrl", formData.githubUrl);
      if (formData.location) fd.append("location", formData.location);

      const res = await fetch("/api/candidates", { method: "POST", body: fd });
      const json = await res.json();

      if (!res.ok) {
        toast.error(json.error?.message ?? "Upload failed");
        return;
      }

      // 201 envelope: { data: { application, warnings, screeningEmail } }
      const data = json.data as {
        application?: { id?: string; candidateId?: string; candidate?: { id?: string } };
        warnings?: string[];
        screeningEmail?: { status?: "SENT" | "FAILED" | "SKIPPED" };
      };
      const candidateId = data?.application?.candidate?.id ?? data?.application?.candidateId;
      const emailStatus = data?.screeningEmail?.status;
      toast.success(
        emailStatus === "SENT"
          ? "Candidate added — screening email sent"
          : emailStatus === "FAILED"
            ? "Candidate added — screening email failed (see email log)"
            : "Candidate added",
      );
      if (data?.warnings && data.warnings.length > 0) {
        toast.warning(data.warnings.join("\n"));
      }
      if (candidateId) {
        router.push(`/candidates/${candidateId}`);
      } else {
        router.push("/candidates");
      }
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
        <CardTitle>Add Candidate</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Job selector */}
          <div className="space-y-2">
            <Label htmlFor="jobId">Job *</Label>
            <select
              id="jobId"
              value={formData.jobId}
              onChange={(e) => handleChange("jobId", e.target.value)}
              className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              required
            >
              {jobs.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                </option>
              ))}
            </select>
          </div>

          {/* Resume upload */}
          <div className="space-y-2">
            <Label>Resume *</Label>
            <div
              className="border-2 border-dashed rounded-md p-6 text-center cursor-pointer hover:border-primary transition-colors"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-6 w-6 mx-auto mb-2 text-muted-foreground" />
              {selectedFile ? (
                <p className="text-sm font-medium">{selectedFile.name}</p>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Click to upload PDF or DOCX (max 10 MB)
                </p>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>
          </div>

          {/* Name fields */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="firstName">First Name *</Label>
              <Input
                id="firstName"
                value={formData.firstName}
                onChange={(e) => handleChange("firstName", e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lastName">Last Name *</Label>
              <Input
                id="lastName"
                value={formData.lastName}
                onChange={(e) => handleChange("lastName", e.target.value)}
                required
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="email">Email *</Label>
            <Input
              id="email"
              type="email"
              value={formData.email}
              onChange={(e) => handleChange("email", e.target.value)}
              required
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="phone">Phone</Label>
            <Input
              id="phone"
              type="tel"
              value={formData.phone}
              onChange={(e) => handleChange("phone", e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="linkedinUrl">LinkedIn URL</Label>
            <Input
              id="linkedinUrl"
              type="url"
              value={formData.linkedinUrl}
              onChange={(e) => handleChange("linkedinUrl", e.target.value)}
              placeholder="https://linkedin.com/in/..."
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="githubUrl">GitHub / Portfolio URL</Label>
            <Input
              id="githubUrl"
              type="url"
              value={formData.githubUrl}
              onChange={(e) => handleChange("githubUrl", e.target.value)}
              placeholder="https://github.com/..."
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="location">Location</Label>
            <Input
              id="location"
              value={formData.location}
              onChange={(e) => handleChange("location", e.target.value)}
              placeholder="City, Country"
            />
          </div>

          <div className="flex gap-2 pt-2">
            <Button type="submit" disabled={loading}>
              {loading ? "Uploading..." : "Upload Resume"}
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
