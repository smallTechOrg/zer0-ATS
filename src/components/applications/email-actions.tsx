"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Mail } from "lucide-react";
import {
  EMAIL_TYPE_LABELS,
  STAGE_LABELS,
  type EmailAction,
  type EmailType,
  type PipelineStage,
} from "@/types/prisma-json";

export interface EmailActionsProps {
  applicationId: string;
  stage: PipelineStage;
  hasFormUrl: boolean;
  hasCalendly: boolean;
  hasInterviewAt: boolean;
  wasInterviewed: boolean;
  smtpConfigured: boolean;
}

interface ActionDef {
  action: EmailAction;
  label: string;
  destructive?: boolean;
}

const ACTIONS: ActionDef[] = [
  { action: "SCREENING", label: "Send screening email" },
  { action: "FORM_REMINDER", label: "Send form reminder" },
  { action: "SHORTLIST", label: "Send shortlist email" },
  { action: "INTERVIEW_REMINDER", label: "Send interview reminder" },
  { action: "REJECTION", label: "Send rejection", destructive: true },
];

const ELIGIBLE_STAGES: Record<EmailAction, readonly PipelineStage[]> = {
  SCREENING: ["NEW", "SCREENING_SENT"],
  FORM_REMINDER: ["SCREENING_SENT"],
  SHORTLIST: ["SHORTLISTED"],
  INTERVIEW_REMINDER: ["INTERVIEW_SCHEDULED"],
  REJECTION: ["NEW", "SCREENING_SENT", "FORM_FILLED", "ON_HOLD", "SHORTLISTED", "INTERVIEW_SCHEDULED", "REJECTED"],
};

/** Mirrors the api.md rules table (src/lib/email/actions.ts → checkEligibility) client-side. */
export function eligibilityReason(
  action: EmailAction,
  p: Omit<EmailActionsProps, "applicationId">
): string | null {
  if (!p.smtpConfigured) return "SMTP is not configured (Settings)";
  if (p.stage === "HIRED") return "Application is Hired (final stage)";
  if (p.stage === "REJECTED" && action !== "REJECTION") {
    return "Application is Rejected; only the rejection email can be re-sent";
  }
  if (!ELIGIBLE_STAGES[action].includes(p.stage)) {
    const from = ELIGIBLE_STAGES[action].map((s) => STAGE_LABELS[s]).join(" / ");
    return `Not available from stage ${STAGE_LABELS[p.stage]} (eligible: ${from})`;
  }
  if ((action === "SCREENING" || action === "FORM_REMINDER") && !p.hasFormUrl) {
    return "Set a screening form URL on the job";
  }
  if (action === "SHORTLIST" && !p.hasCalendly) {
    return "Set a Calendly link on the job or in Settings";
  }
  if (action === "INTERVIEW_REMINDER" && !p.hasInterviewAt) {
    return "Set the interview date first";
  }
  return null;
}

export function resolveEmailType(action: EmailAction, wasInterviewed: boolean): EmailType {
  if (action === "REJECTION") return wasInterviewed ? "REJECTION_POST_INTERVIEW" : "REJECTION_PRE_INTERVIEW";
  return action;
}

const SUCCESS_TOAST: Record<EmailAction, string> = {
  SCREENING: "Screening email sent",
  FORM_REMINDER: "Form reminder sent",
  SHORTLIST: "Shortlist email sent",
  INTERVIEW_REMINDER: "Interview reminder sent",
  REJECTION: "Rejection sent — stage set to Rejected",
};

interface PreviewState {
  type: EmailType;
  subject: string;
  html: string;
  missingVariables: string[];
}

export function EmailActions(props: EmailActionsProps) {
  const { applicationId } = props;
  const router = useRouter();
  const [pending, setPending] = useState<EmailAction | null>(null);
  const [previewLoading, setPreviewLoading] = useState<EmailAction | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [confirmRejection, setConfirmRejection] = useState(false);

  async function send(action: EmailAction) {
    setPending(action);
    try {
      const res = await fetch(`/api/applications/${applicationId}/emails`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: action }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error?.message ?? `Failed to send (${res.status})`);
        return;
      }
      const data = json.data as { ok: boolean; error?: string } | undefined;
      if (!data || data.ok === false) {
        toast.error(data?.error ?? "Email failed to send");
      } else {
        toast.success(SUCCESS_TOAST[action]);
      }
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setPending(null);
    }
  }

  async function openPreview(action: EmailAction) {
    const type = resolveEmailType(action, props.wasInterviewed);
    setPreviewLoading(action);
    try {
      const res = await fetch(`/api/email-templates/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, applicationId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error?.message ?? "Failed to render preview");
        return;
      }
      setPreview({
        type,
        subject: json.data?.subject ?? "",
        html: json.data?.html ?? "",
        missingVariables: json.data?.missingVariables ?? [],
      });
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setPreviewLoading(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <Mail className="h-4 w-4" />
          Email actions
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {ACTIONS.map(({ action, label, destructive }) => {
          const reason = eligibilityReason(action, props);
          const disabled = reason !== null || pending !== null;
          return (
            <div key={action} className="flex items-center gap-2">
              <span title={reason ?? undefined} className="flex-1">
                <Button
                  size="sm"
                  variant={destructive ? "destructive" : "outline"}
                  className="w-full justify-start"
                  disabled={disabled}
                  title={reason ?? undefined}
                  onClick={() => (action === "REJECTION" ? setConfirmRejection(true) : send(action))}
                >
                  {pending === action ? "Sending..." : label}
                </Button>
              </span>
              <button
                type="button"
                className="text-xs text-muted-foreground hover:underline disabled:opacity-50 shrink-0"
                disabled={previewLoading !== null}
                onClick={() => openPreview(action)}
              >
                {previewLoading === action ? "…" : "Preview"}
              </button>
            </div>
          );
        })}
      </CardContent>

      {/* Rejection confirm dialog */}
      <Dialog open={confirmRejection} onOpenChange={setConfirmRejection}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send rejection email?</DialogTitle>
            <DialogDescription className="space-y-2">
              <span className="block">
                Template:{" "}
                <strong>
                  {props.wasInterviewed
                    ? "Post-interview rejection (candidate was interviewed)"
                    : "Pre-interview rejection"}
                </strong>
              </span>
              <span className="block">
                {props.stage === "REJECTED"
                  ? "The application is already Rejected; the email will be re-sent."
                  : "Once sent, the stage will become Rejected."}
              </span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmRejection(false)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={pending !== null}
              onClick={async () => {
                setConfirmRejection(false);
                await send("REJECTION");
              }}
            >
              Send rejection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Preview dialog */}
      <Dialog open={preview !== null} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{preview ? EMAIL_TYPE_LABELS[preview.type] : "Preview"}</DialogTitle>
            <DialogDescription>Rendered with this application&apos;s values.</DialogDescription>
          </DialogHeader>
          {preview && (
            <div className="space-y-3">
              <div className="text-sm">
                <span className="text-muted-foreground">Subject: </span>
                <span className="font-medium">{preview.subject}</span>
              </div>
              {preview.missingVariables.length > 0 && (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-1">
                  Empty variables: {preview.missingVariables.join(", ")}
                </p>
              )}
              <div
                className="border rounded-md p-4 text-sm max-h-[60vh] overflow-auto prose prose-sm max-w-none"
                dangerouslySetInnerHTML={{ __html: preview.html }}
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
