"use client";

import { useState, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Upload, X } from "lucide-react";

interface Job {
  id: string;
  title: string;
}

interface ImportFormProps {
  jobs: Job[];
  onClose?: () => void;
  onImported?: (created: number) => void;
}

interface ImportResult {
  created: number;
  skipped: number;
  errors: string[];
}

export function ImportForm({ jobs, onClose, onImported }: ImportFormProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [jobId, setJobId] = useState(jobs[0]?.id ?? "");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.endsWith(".csv") && file.type !== "text/csv") {
      toast.error("Only CSV files are accepted");
      return;
    }
    setSelectedFile(file);
    setResult(null);
  }

  async function handleImport() {
    if (!selectedFile) {
      toast.error("Please select a CSV file");
      return;
    }
    if (!jobId) {
      toast.error("Please select a job");
      return;
    }

    setLoading(true);
    try {
      const fd = new FormData();
      fd.append("csv", selectedFile);
      fd.append("jobId", jobId);

      const res = await fetch("/api/candidates/import", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();

      if (!res.ok) {
        toast.error(json.error?.message ?? "Import failed");
        return;
      }

      const data = json.data as ImportResult;
      setResult(data);
      toast.success(`Import complete: ${data.created} created, ${data.skipped} skipped`);
      onImported?.(data.created);
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card className="max-w-lg">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-base">Import Candidates from CSV</CardTitle>
          {onClose && (
            <Button size="sm" variant="ghost" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Expected header row:
          <br />
          <code className="bg-muted px-1 rounded text-xs">firstName,lastName,email,phone,linkedinUrl,githubUrl,location</code>
          <br />
          First three columns are required. Rows where email+job already exists will be skipped.
        </p>

        <div className="space-y-2">
          <Label htmlFor="import-job">Job *</Label>
          <select
            id="import-job"
            value={jobId}
            onChange={(e) => setJobId(e.target.value)}
            className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
            required
          >
            {jobs.map((job) => (
              <option key={job.id} value={job.id}>
                {job.title}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2">
          <Label>CSV File *</Label>
          <div
            className="border-2 border-dashed rounded-md p-4 text-center cursor-pointer hover:border-primary transition-colors"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-5 w-5 mx-auto mb-1 text-muted-foreground" />
            {selectedFile ? (
              <p className="text-sm font-medium">{selectedFile.name}</p>
            ) : (
              <p className="text-sm text-muted-foreground">Click to select a CSV file</p>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>
        </div>

        {result && (
          <div className="rounded-md border p-3 space-y-1 text-sm">
            <p><span className="font-medium text-green-600">{result.created} created</span></p>
            <p><span className="text-muted-foreground">{result.skipped} skipped (already exists)</span></p>
            {result.errors.length > 0 && (
              <div className="mt-2">
                <p className="font-medium text-destructive">Errors:</p>
                <ul className="list-disc list-inside text-xs text-destructive space-y-0.5">
                  {result.errors.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="flex gap-2">
          <Button onClick={handleImport} disabled={loading || !selectedFile}>
            {loading ? "Importing..." : "Import"}
          </Button>
          {onClose && (
            <Button variant="outline" onClick={onClose}>
              {result ? "Done" : "Cancel"}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
