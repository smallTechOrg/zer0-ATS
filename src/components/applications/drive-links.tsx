"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, ExternalLink, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface DriveLinksProps {
  applicationId: string;
  jdLink: { id: string; webViewLink: string } | null;
  jobFolderLink: { id: string; webViewLink: string } | null;
  submissionDocId: string | null;
  feedbackDocId: string | null;
  feedbackDocSyncedAt: string | null;
}

function docViewLink(docId: string): string {
  return `https://docs.google.com/document/d/${docId}/edit`;
}

export function DriveLinks({
  applicationId,
  jdLink,
  jobFolderLink,
  submissionDocId: initialSubmissionDocId,
  feedbackDocId: initialFeedbackDocId,
  feedbackDocSyncedAt,
}: DriveLinksProps) {
  const router = useRouter();
  const [submissionDocId, setSubmissionDocId] = useState(initialSubmissionDocId);
  const [feedbackDocId, setFeedbackDocId] = useState(initialFeedbackDocId);
  const [creatingSubmission, setCreatingSubmission] = useState(false);
  const [writingFeedback, setWritingFeedback] = useState(false);

  async function handleCreateSubmissionDoc() {
    if (creatingSubmission) return;
    setCreatingSubmission(true);
    try {
      const res = await fetch(`/api/applications/${applicationId}/submission-doc`, { method: "POST" });
      const json = await res.json();
      if (res.status === 409 && json?.error?.details?.docId) {
        setSubmissionDocId(json.error.details.docId);
        toast.info("Submission doc already exists");
        return;
      }
      if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
      setSubmissionDocId(json.data.docId);
      toast.success("Submission doc created");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to create submission doc");
    } finally {
      setCreatingSubmission(false);
    }
  }

  async function handleWriteFeedbackDoc() {
    if (writingFeedback) return;
    setWritingFeedback(true);
    try {
      const res = await fetch(`/api/applications/${applicationId}/feedback-doc`, { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message ?? `Request failed (${res.status})`);
      setFeedbackDocId(json.data.docId);
      toast.success("Feedback doc updated");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to write feedback doc");
    } finally {
      setWritingFeedback(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Google Drive</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          {jobFolderLink && (
            <Button asChild variant="outline" size="sm">
              <a href={jobFolderLink.webViewLink} target="_blank" rel="noreferrer">
                Job folder <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden />
              </a>
            </Button>
          )}
          {jdLink && (
            <Button asChild variant="outline" size="sm">
              <a href={jdLink.webViewLink} target="_blank" rel="noreferrer">
                <FileText className="mr-1 h-3.5 w-3.5" aria-hidden />
                JD
              </a>
            </Button>
          )}
        </div>

        <div className="flex items-center justify-between border-t pt-3">
          <span className="text-sm text-muted-foreground">Submission doc</span>
          {submissionDocId ? (
            <Button asChild variant="outline" size="sm">
              <a href={docViewLink(submissionDocId)} target="_blank" rel="noreferrer">
                Open <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden />
              </a>
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={handleCreateSubmissionDoc} disabled={creatingSubmission}>
              {creatingSubmission ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : "Create submission doc"}
            </Button>
          )}
        </div>

        <div className="flex items-center justify-between border-t pt-3">
          <span className="text-sm text-muted-foreground">
            Feedback doc
            {feedbackDocSyncedAt && (
              <span className="ml-1 text-xs">(synced {new Date(feedbackDocSyncedAt).toLocaleString()})</span>
            )}
          </span>
          <div className="flex gap-2">
            {feedbackDocId && (
              <Button asChild variant="outline" size="sm">
                <a href={docViewLink(feedbackDocId)} target="_blank" rel="noreferrer">
                  Open <ExternalLink className="ml-1 h-3.5 w-3.5" aria-hidden />
                </a>
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={handleWriteFeedbackDoc} disabled={writingFeedback}>
              {writingFeedback ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : feedbackDocId ? (
                "Sync now"
              ) : (
                "Write feedback doc"
              )}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default DriveLinks;
