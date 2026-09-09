"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

interface DrivePanelProps {
  jobId: string;
  driveFolderId: string | null;
  trackerSheetId: string | null;
  masterTabName: string | null;
  statusTabName: string | null;
  responsesTabName: string | null;
  lastSyncAt: string | null;
}

interface SheetTab {
  title: string;
  headers: string[];
  looksLike: string | null;
}

interface SyncReportSummary {
  pulledCreated: number;
  pulledUpdated: number;
  pushed: number;
  conflicts: number;
  archived: number;
  errors: string[];
}

export function DrivePanel(props: DrivePanelProps) {
  const router = useRouter();
  const [folderInput, setFolderInput] = useState(props.driveFolderId ?? "");
  const [linking, setLinking] = useState(false);

  const [tabs, setTabs] = useState<SheetTab[] | null>(null);
  const [tabsError, setTabsError] = useState<string | null>(null);
  const [masterTab, setMasterTab] = useState(props.masterTabName ?? "");
  const [statusTab, setStatusTab] = useState(props.statusTabName ?? "");
  const [savingTabs, setSavingTabs] = useState(false);

  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (!props.trackerSheetId) return;
    fetch(`/api/jobs/${props.jobId}/sheet-tabs`)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
        setTabs(body.data.tabs);
        if (!props.masterTabName && body.data.suggested.masterTabName) {
          setMasterTab(body.data.suggested.masterTabName);
        }
        if (!props.statusTabName && body.data.suggested.statusTabName) {
          setStatusTab(body.data.suggested.statusTabName);
        }
      })
      .catch((e) => setTabsError(e instanceof Error ? e.message : "Failed to load sheet tabs"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.trackerSheetId, props.jobId]);

  async function handleLink() {
    if (linking || !folderInput.trim()) return;
    setLinking(true);
    try {
      const res = await fetch(`/api/jobs/${props.jobId}/link-drive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ driveFolderId: folderInput.trim(), createMissing: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
      const warnings: string[] = json.data?.warnings ?? [];
      if (warnings.length > 0) {
        toast.warning(`Linked with ${warnings.length} warning(s): ${warnings.join("; ")}`);
      } else {
        toast.success("Job linked to Drive folder");
      }
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to link Drive folder");
    } finally {
      setLinking(false);
    }
  }

  async function handleSaveTabs() {
    if (savingTabs) return;
    setSavingTabs(true);
    try {
      const res = await fetch(`/api/jobs/${props.jobId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          masterTabName: masterTab || null,
          statusTabName: statusTab || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
      toast.success("Sheet tabs saved");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save sheet tabs");
    } finally {
      setSavingTabs(false);
    }
  }

  async function handleSync() {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await fetch(`/api/jobs/${props.jobId}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dryRun: false }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
      const r: SyncReportSummary = json.data.report;
      const parts = [
        r.pulledCreated ? `${r.pulledCreated} created` : null,
        r.pulledUpdated ? `${r.pulledUpdated} updated` : null,
        r.pushed ? `${r.pushed} pushed` : null,
        r.conflicts ? `${r.conflicts} conflicts` : null,
        r.archived ? `${r.archived} archived` : null,
      ].filter(Boolean);
      if (r.errors?.length) {
        toast.error(`Sync finished with errors: ${r.errors.join("; ")}`);
      } else {
        toast.success(parts.length ? `Sync complete — ${parts.join(", ")}` : "Sync complete — no changes");
      }
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Google Drive</CardTitle>
        <CardDescription>Link this job&apos;s Drive folder and tracker sheet, then sync on demand.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!props.driveFolderId ? (
          <div className="space-y-1.5">
            <Label htmlFor="jobDriveFolder">Drive folder (ID or URL)</Label>
            <div className="flex gap-2">
              <Input
                id="jobDriveFolder"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/…"
              />
              <Button type="button" variant="outline" onClick={handleLink} disabled={linking || !folderInput.trim()}>
                {linking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : "Link"}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <a
              href={`https://drive.google.com/drive/folders/${props.driveFolderId}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-sm underline"
            >
              Open job folder in Drive <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>

            {!props.trackerSheetId ? (
              <p className="text-sm text-muted-foreground">No tracker spreadsheet found in this folder yet.</p>
            ) : (
              <div className="space-y-3 border-t pt-3">
                {tabsError && <p className="text-sm text-destructive">{tabsError}</p>}
                {!tabsError && !tabs && (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading sheet tabs…
                  </p>
                )}
                {tabs && (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="masterTab">Master tab</Label>
                      <select
                        id="masterTab"
                        className={SELECT_CLASS}
                        value={masterTab}
                        onChange={(e) => setMasterTab(e.target.value)}
                      >
                        <option value="">— none —</option>
                        {tabs.map((t) => (
                          <option key={t.title} value={t.title}>
                            {t.title}
                            {t.looksLike ? ` (${t.looksLike})` : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="statusTab">Status tab</Label>
                      <select
                        id="statusTab"
                        className={SELECT_CLASS}
                        value={statusTab}
                        onChange={(e) => setStatusTab(e.target.value)}
                      >
                        <option value="">— none —</option>
                        {tabs.map((t) => (
                          <option key={t.title} value={t.title}>
                            {t.title}
                            {t.looksLike ? ` (${t.looksLike})` : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">
                  Responses tab: {props.responsesTabName ?? "auto-detected on next sync"}
                </p>
                <Button type="button" variant="outline" size="sm" onClick={handleSaveTabs} disabled={savingTabs}>
                  {savingTabs ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : "Save tabs"}
                </Button>
              </div>
            )}

            <div className="flex items-center justify-between border-t pt-3">
              <p className="text-xs text-muted-foreground">
                {props.lastSyncAt
                  ? `Last synced ${new Date(props.lastSyncAt).toLocaleString()}`
                  : "Never synced"}
              </p>
              <Button type="button" size="sm" onClick={handleSync} disabled={syncing || !props.trackerSheetId}>
                {syncing ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <>
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                    Sync now
                  </>
                )}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default DrivePanel;
