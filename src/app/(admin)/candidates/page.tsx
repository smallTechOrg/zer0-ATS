"use client";

import { useState, useEffect } from "react";
import { UploadForm } from "@/components/candidates/upload-form";
import { ImportForm } from "@/components/candidates/import-form";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Upload, FileSpreadsheet } from "lucide-react";

interface Job {
  id: string;
  title: string;
}

export default function CandidatesPage() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<"upload" | "import">("upload");
  const [importDone, setImportDone] = useState(false);

  useEffect(() => {
    fetch("/api/jobs?status=OPEN")
      .then((r) => r.json())
      .then((json) => {
        if (json.data) setJobs(json.data.map((j: Job) => ({ id: j.id, title: j.title })));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Add Candidate</h1>
        </div>
        <div className="text-sm text-muted-foreground">Loading...</div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Add Candidate</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Upload a resume or import multiple candidates from a CSV file.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant={mode === "upload" ? "default" : "outline"}
            size="sm"
            onClick={() => setMode("upload")}
          >
            <Upload className="h-4 w-4 mr-1" />
            Upload Resume
          </Button>
          <Button
            variant={mode === "import" ? "default" : "outline"}
            size="sm"
            onClick={() => { setMode("import"); setImportDone(false); }}
          >
            <FileSpreadsheet className="h-4 w-4 mr-1" />
            CSV Import
          </Button>
        </div>
      </div>

      {jobs.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center">
            <p className="text-muted-foreground">
              No open jobs found. Create a job first to add candidates.
            </p>
          </CardContent>
        </Card>
      ) : mode === "upload" ? (
        <UploadForm jobs={jobs} />
      ) : (
        <ImportForm
          jobs={jobs}
          onClose={() => setMode("upload")}
          onImported={(created) => {
            setImportDone(true);
          }}
        />
      )}

      {importDone && mode === "import" && (
        <Card>
          <CardContent className="py-4 text-center">
            <p className="text-sm text-muted-foreground">
              Import complete. Visit <strong>Jobs</strong> to see the candidate pipeline.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
