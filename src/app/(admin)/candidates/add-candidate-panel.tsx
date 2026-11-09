"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UploadForm } from "@/components/candidates/upload-form";
import { ImportForm } from "@/components/candidates/import-form";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Upload, FileSpreadsheet, X } from "lucide-react";

interface Job {
  id: string;
  title: string;
}

interface AddCandidatePanelProps {
  jobs: Job[];
  /** Pre-selected job for the upload form (from `?jobId=`). */
  defaultJobId?: string;
  /** Open the upload drawer on first render (e.g. `/candidates?jobId=` from a job page). */
  initialOpen?: boolean;
}

/**
 * "Add Candidate" / "Import CSV" buttons plus the drawer holding the upload or
 * CSV import form. Client-only so the surrounding list page can stay a server
 * component driven by URL search params.
 */
export function AddCandidatePanel({ jobs, defaultJobId, initialOpen = false }: AddCandidatePanelProps) {
  const router = useRouter();
  const [mode, setMode] = useState<"closed" | "upload" | "import">(initialOpen ? "upload" : "closed");
  const [importDone, setImportDone] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Button
          variant={mode === "import" ? "default" : "outline"}
          size="sm"
          onClick={() => {
            setMode(mode === "import" ? "closed" : "import");
            setImportDone(false);
          }}
        >
          <FileSpreadsheet className="h-4 w-4 mr-1" />
          Import CSV
        </Button>
        <Button
          variant={mode === "upload" ? "default" : "outline"}
          size="sm"
          onClick={() => setMode(mode === "upload" ? "closed" : "upload")}
        >
          <Upload className="h-4 w-4 mr-1" />
          Add Candidate
        </Button>
      </div>

      {mode !== "closed" && (
        <Card>
          <CardContent className="pt-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-semibold">{mode === "upload" ? "Add Candidate" : "Import CSV"}</h2>
                <p className="text-xs text-muted-foreground mt-1">
                  New candidates are added to the tracker sheet at the next sync.
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setMode("closed")} aria-label="Close">
                <X className="h-4 w-4" />
              </Button>
            </div>

            {jobs.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">
                No open jobs found. Create a job first to add candidates.
              </p>
            ) : mode === "upload" ? (
              <UploadForm jobs={jobs} defaultJobId={defaultJobId} />
            ) : (
              <ImportForm
                jobs={jobs}
                onClose={() => setMode("closed")}
                onImported={() => {
                  setImportDone(true);
                  router.refresh();
                }}
              />
            )}

            {importDone && mode === "import" && (
              <p className="text-sm text-muted-foreground text-center">
                Import complete. The new candidates appear in the list below.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
