"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, AlertTriangle, Loader2, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface GoogleStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
  scopes: string[];
  expiresAt: string | null;
  hiringRootFolderId: string | null;
  rootFolderReachable: boolean;
  rootFolderName: string | null;
  error: string | null;
}

async function fetchStatus(): Promise<GoogleStatus> {
  const res = await fetch("/api/google/status");
  if (!res.ok) throw new Error(`Failed to load Google status (${res.status})`);
  const body = (await res.json()) as { data: GoogleStatus };
  return body.data;
}

export function GoogleWorkspaceCard() {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [rootFolderInput, setRootFolderInput] = useState("");
  const [savingRootFolder, setSavingRootFolder] = useState(false);

  function load() {
    fetchStatus()
      .then((s) => {
        setStatus(s);
        setLoadError(null);
        setRootFolderInput(s.hiringRootFolderId ?? "");
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Failed to load status"));
  }

  useEffect(() => {
    load();
  }, []);

  async function handleDisconnect() {
    if (disconnecting) return;
    setDisconnecting(true);
    try {
      const res = await fetch("/api/google/disconnect", { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
      }
      toast.success("Google account disconnected");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to disconnect");
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleSaveRootFolder() {
    if (savingRootFolder) return;
    setSavingRootFolder(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hiringRootFolderId: rootFolderInput }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
      }
      toast.success("Hiring root folder saved");
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save root folder");
    } finally {
      setSavingRootFolder(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <span className="font-bold">Google Workspace</span>
          {status?.connected && (
            <Badge variant="secondary" className="gap-1">
              <CheckCircle2 className="h-3 w-3" aria-hidden />
              Connected
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          Connect the Google account used to sync candidate submissions, tracker sheets and feedback docs with
          Drive.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadError && (
          <p className="flex items-center gap-1.5 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4" aria-hidden />
            {loadError}
          </p>
        )}

        {status && !status.configured && (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <AlertTriangle className="h-4 w-4" aria-hidden />
            Google OAuth client is not configured on the server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).
          </p>
        )}

        {status?.configured && !status.connected && (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">No Google account connected yet.</p>
            <Button asChild>
              <a href="/api/google/oauth/start">Connect Google Account</a>
            </Button>
          </div>
        )}

        {status?.configured && status.connected && (
          <div className="space-y-4">
            <div className="text-sm">
              <span className="text-muted-foreground">Connected as </span>
              <span className="font-medium">{status.email}</span>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="hiringRootFolderId">Hiring Root Folder (Drive folder ID or URL)</Label>
              <div className="flex gap-2">
                <Input
                  id="hiringRootFolderId"
                  value={rootFolderInput}
                  onChange={(e) => setRootFolderInput(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/…"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSaveRootFolder}
                  disabled={savingRootFolder || rootFolderInput.trim() === (status.hiringRootFolderId ?? "")}
                >
                  {savingRootFolder ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : "Save"}
                </Button>
              </div>
              {status.hiringRootFolderId && (
                <p className="flex items-center gap-1.5 text-xs">
                  {status.rootFolderReachable ? (
                    <span className="flex items-center gap-1 text-muted-foreground">
                      <CheckCircle2 className="h-3.5 w-3.5 text-green-600" aria-hidden />
                      Reachable — {status.rootFolderName}
                      <a
                        href={`https://drive.google.com/drive/folders/${status.hiringRootFolderId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 underline"
                      >
                        Open <ExternalLink className="h-3 w-3" aria-hidden />
                      </a>
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-destructive">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                      {status.error ?? "Folder not reachable"}
                    </span>
                  )}
                </p>
              )}
            </div>

            <Button type="button" variant="outline" onClick={handleDisconnect} disabled={disconnecting}>
              {disconnecting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : "Disconnect"}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
