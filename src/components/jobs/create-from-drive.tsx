"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, FolderOpen, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface DriveFolder {
  id: string;
  name: string;
  webViewLink: string;
  linkedJobId: string | null;
}

export function CreateJobFromDrive() {
  const router = useRouter();
  const [folders, setFolders] = useState<DriveFolder[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    fetch("/api/google/root-folders")
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
        setFolders(body.data.folders);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Failed to load Drive folders"));
  }, []);

  const selected = folders?.find((f) => f.id === selectedId) ?? null;

  async function handleCreate() {
    if (!selected || creating) return;
    setCreating(true);
    try {
      const res = await fetch("/api/jobs/from-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          driveFolderId: selected.id,
          title: title.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
      const warnings: string[] = json.data?.linked?.warnings ?? [];
      if (warnings.length > 0) {
        toast.warning(`Job created with ${warnings.length} warning(s): ${warnings.join("; ")}`);
      } else {
        toast.success("Job created from Drive folder");
      }
      router.push(`/jobs/${json.data.job.id}`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to create job from Drive");
    } finally {
      setCreating(false);
    }
  }

  if (loadError) {
    return (
      <Card className="max-w-2xl">
        <CardContent className="py-8 text-center text-sm text-destructive">{loadError}</CardContent>
      </Card>
    );
  }

  if (!folders) {
    return (
      <Card className="max-w-2xl">
        <CardContent className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Loading Drive folders…
        </CardContent>
      </Card>
    );
  }

  if (folders.length === 0) {
    return (
      <Card className="max-w-2xl">
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          No subfolders found under the Hiring root folder. Create a job folder in Drive first.
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>Create job from Drive</CardTitle>
        <CardDescription>
          Pick a folder under the Hiring root. The job will be linked to it (resumes/, submissions/, feedback/
          subfolders and a tracker sheet are created if missing), and the JD doc (if present) becomes the
          description.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          {folders.map((folder) => (
            <button
              key={folder.id}
              type="button"
              disabled={Boolean(folder.linkedJobId)}
              onClick={() => setSelectedId(folder.id)}
              className={cn(
                "flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-sm transition-colors",
                folder.linkedJobId
                  ? "cursor-not-allowed opacity-50"
                  : selectedId === folder.id
                    ? "border-primary bg-accent"
                    : "hover:bg-accent"
              )}
            >
              <span className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-muted-foreground" aria-hidden />
                {folder.name}
              </span>
              {folder.linkedJobId ? (
                <span className="text-xs text-muted-foreground">Already linked</span>
              ) : (
                <a
                  href={folder.webViewLink}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-0.5 text-xs text-muted-foreground underline"
                >
                  Open <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              )}
            </button>
          ))}
        </div>

        {selected && (
          <div className="space-y-1.5">
            <Label htmlFor="driveJobTitle">Job title (optional — defaults to folder name)</Label>
            <Input
              id="driveJobTitle"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={selected.name}
            />
          </div>
        )}

        <Button type="button" onClick={handleCreate} disabled={!selected || creating}>
          {creating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : "Create Job"}
        </Button>
      </CardContent>
    </Card>
  );
}
