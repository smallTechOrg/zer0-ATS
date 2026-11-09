"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RatingBadge } from "@/components/applications/stage-badge";
import { MessageSquareText, Pencil, Trash2 } from "lucide-react";
import {
  CRITERIA_LABELS,
  RATING_LABELS,
  type CriteriaKey,
  type CriteriaScores,
  type FeedbackSource,
} from "@/types/prisma-json";

export interface FeedbackItem {
  id: string;
  interviewerName: string;
  rating: number;
  criteriaScores: CriteriaScores;
  notes: string;
  source: FeedbackSource | string;
  submittedAt: Date | string;
}

export interface FeedbackSummary {
  count: number;
  averageRating: number | null;
  recommendCount: number;
  perCriteriaAverage: Partial<Record<CriteriaKey, number>>;
}

interface FeedbackPanelProps {
  applicationId: string;
  feedbacks: FeedbackItem[];
  summary: FeedbackSummary;
}

const SUGGESTED_INTERVIEWERS = ["Sai", "Vivek", "Gunjan"];

const CRITERIA_GROUPS: { title: string; keys: CriteriaKey[] }[] = [
  { title: "Common", keys: ["communication", "leadership"] },
  { title: "Technical", keys: ["problemDesign", "problemSolving", "programming", "systemDesign"] },
  { title: "Marketing", keys: ["gtmStrategy", "analyticsData"] },
];

const RATINGS = [1, 2, 3, 4] as const;

type Rating = (typeof RATINGS)[number];

interface FormState {
  interviewerName: string;
  rating: Rating | null;
  criteria: Record<CriteriaKey, string>;
  notes: string;
}

function emptyForm(): FormState {
  return {
    interviewerName: "",
    rating: null,
    criteria: {
      communication: "", leadership: "", problemDesign: "", problemSolving: "",
      programming: "", systemDesign: "", gtmStrategy: "", analyticsData: "",
    },
    notes: "",
  };
}

function fromItem(item: FeedbackItem): FormState {
  const f = emptyForm();
  f.interviewerName = item.interviewerName;
  f.rating = (RATINGS.includes(item.rating as Rating) ? item.rating : null) as Rating | null;
  f.notes = item.notes;
  for (const k of Object.keys(f.criteria) as CriteriaKey[]) {
    const v = item.criteriaScores[k];
    f.criteria[k] = typeof v === "number" ? String(v) : "";
  }
  return f;
}

type Errors = Partial<Record<"interviewerName" | "rating" | "notes" | CriteriaKey, string>>;

function validate(f: FormState): Errors {
  const e: Errors = {};
  const name = f.interviewerName.trim();
  if (name.length < 1) e.interviewerName = "Interviewer name is required";
  else if (name.length > 80) e.interviewerName = "Max 80 characters";
  if (f.rating === null) e.rating = "Pick a rating";
  if (f.notes.trim().length < 1) e.notes = "Notes are required";
  for (const k of Object.keys(f.criteria) as CriteriaKey[]) {
    const raw = f.criteria[k].trim();
    if (raw === "") continue;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > 10) e[k] = "0–10";
  }
  return e;
}

function toPayload(f: FormState) {
  const criteriaScores: CriteriaScores = {};
  for (const k of Object.keys(f.criteria) as CriteriaKey[]) {
    const raw = f.criteria[k].trim();
    if (raw !== "") criteriaScores[k] = Number(raw);
  }
  return {
    interviewerName: f.interviewerName.trim(),
    rating: f.rating,
    criteriaScores,
    notes: f.notes.trim(),
  };
}

export function FeedbackPanel({ applicationId, feedbacks, summary }: FeedbackPanelProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<FeedbackItem | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const existingNames = Array.from(
    new Set([...feedbacks.map((f) => f.interviewerName), ...SUGGESTED_INTERVIEWERS])
  );

  function openAdd() {
    setEditing(null);
    setForm(emptyForm());
    setErrors({});
    setOpen(true);
  }

  function openEdit(item: FeedbackItem) {
    setEditing(item);
    setForm(fromItem(item));
    setErrors({});
    setOpen(true);
  }

  async function submit() {
    const errs = validate(form);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setSaving(true);
    try {
      const url = editing
        ? `/api/applications/${applicationId}/feedback/${editing.id}`
        : `/api/applications/${applicationId}/feedback`;
      const res = await fetch(url, {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(toPayload(form)),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error?.message ?? "Failed to save feedback");
        return;
      }
      toast.success(editing ? "Feedback updated" : res.status === 200 ? "Feedback updated (existing interviewer)" : "Feedback saved");
      setOpen(false);
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setSaving(false);
    }
  }

  async function remove(item: FeedbackItem) {
    if (!window.confirm(`Delete feedback from ${item.interviewerName}?`)) return;
    setDeleting(item.id);
    try {
      const res = await fetch(`/api/applications/${applicationId}/feedback/${item.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error?.message ?? "Failed to delete feedback");
        return;
      }
      toast.success("Feedback deleted");
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setDeleting(null);
    }
  }

  const criteriaWithData = (Object.keys(summary.perCriteriaAverage) as CriteriaKey[]).filter(
    (k) => typeof summary.perCriteriaAverage[k] === "number"
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base flex items-center gap-2">
          <MessageSquareText className="h-4 w-4" />
          Interview Feedback
        </CardTitle>
        <Button size="sm" onClick={openAdd}>+ Add feedback</Button>
      </CardHeader>
      <CardContent className="space-y-4">
        {feedbacks.length === 0 ? (
          <p className="text-sm text-muted-foreground">No interview feedback yet.</p>
        ) : (
          <>
            {/* Summary strip */}
            <div className="rounded-md bg-muted/50 p-3 space-y-3">
              <p className="text-sm font-medium">
                Average rating {summary.averageRating != null ? summary.averageRating.toFixed(1) : "—"} / 4
                {" · "}
                {summary.count} {summary.count === 1 ? "interviewer" : "interviewers"}
                {" · "}
                {summary.recommendCount} recommend
              </p>
              {criteriaWithData.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
                  {criteriaWithData.map((k) => {
                    const v = summary.perCriteriaAverage[k] as number;
                    return (
                      <div key={k} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span>{CRITERIA_LABELS[k]}</span>
                          <span className="font-medium">{v.toFixed(1)}/10</span>
                        </div>
                        <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                          <div className="h-full bg-primary rounded-full" style={{ width: `${(v / 10) * 100}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Per-interviewer cards */}
            <div className="space-y-3">
              {feedbacks.map((item) => {
                const chips = (Object.keys(item.criteriaScores) as CriteriaKey[]).filter(
                  (k) => typeof item.criteriaScores[k] === "number" && CRITERIA_LABELS[k]
                );
                return (
                  <div key={item.id} className="border rounded-md p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{item.interviewerName}</span>
                        <RatingBadge rating={item.rating} />
                        {item.source === "DRIVE_IMPORT" && (
                          <span className="text-[10px] uppercase tracking-wide rounded border px-1.5 py-0.5 text-muted-foreground">
                            via Drive import
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label="Edit feedback"
                          title="Edit"
                          className="p-1 text-muted-foreground hover:text-foreground"
                          onClick={() => openEdit(item)}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label="Delete feedback"
                          title="Delete"
                          className="p-1 text-muted-foreground hover:text-destructive disabled:opacity-50"
                          disabled={deleting === item.id}
                          onClick={() => remove(item)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                    {chips.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {chips.map((k) => (
                          <span key={k} className="text-xs rounded-full bg-muted px-2 py-0.5">
                            {CRITERIA_LABELS[k]} {item.criteriaScores[k]}/10
                          </span>
                        ))}
                      </div>
                    )}
                    <p className="text-sm whitespace-pre-wrap">{item.notes}</p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(item.submittedAt).toLocaleString()}
                    </p>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </CardContent>
      <CardFooter className="flex items-center justify-between border-t pt-4">
        <p className="text-xs text-muted-foreground">Feedback doc sync — Available in Phase 5</p>
        <Button size="sm" variant="outline" disabled title="Available in Phase 5">
          Sync to Drive
        </Button>
      </CardFooter>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit feedback" : "Add feedback"}</DialogTitle>
            <DialogDescription>
              One feedback per interviewer; submitting for an existing name updates it.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5">
            <div className="space-y-1">
              <Label htmlFor="fb-interviewer">Interviewer name</Label>
              <Input
                id="fb-interviewer"
                list="fb-interviewer-names"
                value={form.interviewerName}
                maxLength={80}
                onChange={(e) => setForm({ ...form, interviewerName: e.target.value })}
                placeholder="e.g. Sai"
              />
              <datalist id="fb-interviewer-names">
                {existingNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              {errors.interviewerName && <p className="text-xs text-destructive">{errors.interviewerName}</p>}
            </div>

            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">Rating</legend>
              <div className="grid grid-cols-2 gap-2">
                {RATINGS.map((r) => (
                  <label
                    key={r}
                    className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm cursor-pointer ${
                      form.rating === r ? "border-primary bg-primary/5" : "border-input hover:bg-muted/50"
                    }`}
                  >
                    <input
                      type="radio"
                      name="fb-rating"
                      value={r}
                      checked={form.rating === r}
                      onChange={() => setForm({ ...form, rating: r })}
                      className="accent-primary"
                    />
                    <span>
                      <span className="font-medium">{r}</span> · {RATING_LABELS[r]}
                    </span>
                  </label>
                ))}
              </div>
              {errors.rating && <p className="text-xs text-destructive">{errors.rating}</p>}
            </fieldset>

            <div className="space-y-3">
              <p className="text-sm font-medium">Criteria <span className="text-muted-foreground font-normal">(optional, 0–10)</span></p>
              {CRITERIA_GROUPS.map((g) => (
                <div key={g.title} className="space-y-2">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">{g.title}</p>
                  <div className="grid grid-cols-2 gap-3">
                    {g.keys.map((k) => (
                      <div key={k} className="space-y-1">
                        <Label htmlFor={`fb-${k}`} className="text-xs">{CRITERIA_LABELS[k]}</Label>
                        <Input
                          id={`fb-${k}`}
                          type="number"
                          min={0}
                          max={10}
                          step={1}
                          inputMode="numeric"
                          value={form.criteria[k]}
                          onChange={(e) =>
                            setForm({ ...form, criteria: { ...form.criteria, [k]: e.target.value } })
                          }
                          placeholder="—"
                        />
                        {errors[k] && <p className="text-xs text-destructive">{errors[k]}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-1">
              <Label htmlFor="fb-notes">Notes <span className="text-destructive">*</span></Label>
              <Textarea
                id="fb-notes"
                rows={4}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Recommendation notes..."
              />
              {errors.notes && <p className="text-xs text-destructive">{errors.notes}</p>}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={submit} disabled={saving}>
              {saving ? "Saving..." : editing ? "Save changes" : "Save feedback"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
