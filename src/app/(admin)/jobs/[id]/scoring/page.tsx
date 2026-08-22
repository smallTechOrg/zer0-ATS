"use client";

import { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// ─── Types ────────────────────────────────────────────────────────────────────

interface CriteriaState {
  skillsWeight: number;
  experienceWeight: number;
  educationWeight: number;
  relevanceWeight: number;
  requiredSkills: string[];
  preferredSkills: string[];
  minExperienceYears: number | null;
  minEducationLevel: string;
}

const DEFAULTS: CriteriaState = {
  skillsWeight: 0.3,
  experienceWeight: 0.25,
  educationWeight: 0.2,
  relevanceWeight: 0.25,
  requiredSkills: [],
  preferredSkills: [],
  minExperienceYears: null,
  minEducationLevel: "NONE",
};

const EDUCATION_OPTIONS: { value: string; label: string }[] = [
  { value: "NONE", label: "None" },
  { value: "ASSOCIATE", label: "Associate" },
  { value: "BACHELOR", label: "Bachelor's" },
  { value: "MASTER", label: "Master's" },
  { value: "PHD", label: "PhD" },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function skillsToText(skills: string[]): string {
  return skills.join(", ");
}

function textToSkills(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function weightsSum(s: CriteriaState): number {
  return s.skillsWeight + s.experienceWeight + s.educationWeight + s.relevanceWeight;
}

function isSumValid(s: CriteriaState): boolean {
  return Math.abs(weightsSum(s) - 1.0) <= 0.001;
}

function isDirty(
  current: CriteriaState,
  reqText: string,
  prefText: string,
  initial: CriteriaState,
): boolean {
  return (
    current.skillsWeight !== initial.skillsWeight ||
    current.experienceWeight !== initial.experienceWeight ||
    current.educationWeight !== initial.educationWeight ||
    current.relevanceWeight !== initial.relevanceWeight ||
    current.minExperienceYears !== initial.minExperienceYears ||
    current.minEducationLevel !== initial.minEducationLevel ||
    reqText !== skillsToText(initial.requiredSkills) ||
    prefText !== skillsToText(initial.preferredSkills)
  );
}

// ─── WeightSlider sub-component ───────────────────────────────────────────────

interface WeightSliderProps {
  label: string;
  value: number; // 0–1
  onChange: (v: number) => void;
}

function WeightSlider({ label, value, onChange }: WeightSliderProps) {
  const pct = Math.round(value * 100);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <Label className="text-sm">{label}</Label>
        <span className="w-10 text-right text-sm font-medium tabular-nums">{pct}%</span>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={pct}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        className="w-full accent-primary"
      />
    </div>
  );
}

// ─── ScoringCriteriaForm ──────────────────────────────────────────────────────

interface FormProps {
  jobId: string;
  jobTitle: string;
  initial: CriteriaState;
}

function ScoringCriteriaForm({ jobId, jobTitle, initial }: FormProps) {
  const [form, setForm] = useState<CriteriaState>(initial);
  const [reqText, setReqText] = useState(skillsToText(initial.requiredSkills));
  const [prefText, setPrefText] = useState(skillsToText(initial.preferredSkills));
  const [saved, setSaved] = useState<CriteriaState>(initial);
  const [saving, setSaving] = useState(false);

  // Sync if parent re-provides initial (e.g. after a save)
  useEffect(() => {
    setForm(initial);
    setSaved(initial);
    setReqText(skillsToText(initial.requiredSkills));
    setPrefText(skillsToText(initial.preferredSkills));
  }, [initial]);

  const sumOk = isSumValid(form);
  const totalPct = Math.round(weightsSum(form) * 100);
  const dirty = isDirty(form, reqText, prefText, saved);
  const canSave = dirty && sumOk && !saving;

  function setWeight(
    key: "skillsWeight" | "experienceWeight" | "educationWeight" | "relevanceWeight",
    value: number,
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;

    setSaving(true);
    try {
      const body = {
        skillsWeight: form.skillsWeight,
        experienceWeight: form.experienceWeight,
        educationWeight: form.educationWeight,
        relevanceWeight: form.relevanceWeight,
        requiredSkills: textToSkills(reqText),
        preferredSkills: textToSkills(prefText),
        minExperienceYears: form.minExperienceYears,
        minEducationLevel: form.minEducationLevel,
      };

      const res = await fetch(`/api/jobs/${jobId}/scoring`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const payload = (await res.json()) as { error?: { message?: string } };
        toast.error(payload.error?.message ?? "Failed to save scoring criteria");
        return;
      }

      const newSaved: CriteriaState = {
        ...body,
      };
      setSaved(newSaved);
      setForm(newSaved);
      setReqText(skillsToText(newSaved.requiredSkills));
      setPrefText(skillsToText(newSaved.preferredSkills));
      toast.success("Scoring criteria saved");
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Back nav */}
      <div className="flex items-center gap-3">
        <Link href={`/jobs/${jobId}`}>
          <Button variant="ghost" size="sm">
            <ArrowLeft className="mr-1 h-4 w-4" />
            Back to {jobTitle}
          </Button>
        </Link>
      </div>

      <div>
        <h1 className="text-2xl font-bold">Scoring Criteria</h1>
        <p className="mt-1 text-sm text-muted-foreground">Job: {jobTitle}</p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Weights card */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Scoring Weights</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <WeightSlider
              label="Skills"
              value={form.skillsWeight}
              onChange={(v) => setWeight("skillsWeight", v)}
            />
            <WeightSlider
              label="Experience"
              value={form.experienceWeight}
              onChange={(v) => setWeight("experienceWeight", v)}
            />
            <WeightSlider
              label="Education"
              value={form.educationWeight}
              onChange={(v) => setWeight("educationWeight", v)}
            />
            <WeightSlider
              label="Relevance"
              value={form.relevanceWeight}
              onChange={(v) => setWeight("relevanceWeight", v)}
            />

            {/* Live sum indicator */}
            <div className="flex items-center justify-between border-t pt-2">
              <span className="text-sm text-muted-foreground">Total</span>
              <span
                className={
                  "text-sm font-semibold tabular-nums " +
                  (sumOk ? "text-green-600" : "text-red-600")
                }
              >
                {totalPct}%{!sumOk && " — must equal 100%"}
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Skills card */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Skills</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="required-skills">Required Skills</Label>
              <Input
                id="required-skills"
                placeholder="e.g. Python, SQL, AWS (comma-separated)"
                value={reqText}
                onChange={(e) => setReqText(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">Comma-separated list</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="preferred-skills">Preferred Skills</Label>
              <Input
                id="preferred-skills"
                placeholder="e.g. Docker, Kubernetes (comma-separated)"
                value={prefText}
                onChange={(e) => setPrefText(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">Comma-separated list</p>
            </div>
          </CardContent>
        </Card>

        {/* Requirements card */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Requirements</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="min-experience">Minimum Experience (years)</Label>
              <Input
                id="min-experience"
                type="number"
                min={0}
                step={0.5}
                placeholder="e.g. 2"
                value={form.minExperienceYears ?? ""}
                onChange={(e) => {
                  const val = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    minExperienceYears: val === "" ? null : Number(val),
                  }));
                }}
                className="w-40"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="min-education">Minimum Education Level</Label>
              <Select
                value={form.minEducationLevel}
                onValueChange={(val) =>
                  setForm((prev) => ({ ...prev, minEducationLevel: val }))
                }
              >
                <SelectTrigger id="min-education" className="w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EDUCATION_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* Save */}
        <div className="flex justify-end">
          <Button type="submit" disabled={!canSave}>
            {saving ? "Saving…" : "Save Criteria"}
          </Button>
        </div>
      </form>
    </div>
  );
}

// ─── Page (default export) ────────────────────────────────────────────────────
//
// Because this file begins with "use client", it is a client component.
// Initial data is loaded via fetch() on mount so prisma is not used here;
// the server-side data fetching happens inside the existing API routes.

export default function JobScoringPage() {
  const params = useParams<{ id: string }>();
  const jobId = params.id;

  const [loading, setLoading] = useState(true);
  const [jobTitle, setJobTitle] = useState("");
  const [initial, setInitial] = useState<CriteriaState>(DEFAULTS);

  useEffect(() => {
    async function load() {
      try {
        const [jobRes, criteriaRes] = await Promise.all([
          fetch(`/api/jobs/${jobId}`),
          fetch(`/api/jobs/${jobId}/scoring`),
        ]);

        if (jobRes.ok) {
          const j = (await jobRes.json()) as { data: { title: string } };
          setJobTitle(j.data.title);
        } else {
          toast.error("Job not found");
        }

        if (criteriaRes.ok) {
          const c = (await criteriaRes.json()) as { data: CriteriaState };
          const d = c.data;
          setInitial({
            skillsWeight: d.skillsWeight,
            experienceWeight: d.experienceWeight,
            educationWeight: d.educationWeight,
            relevanceWeight: d.relevanceWeight,
            requiredSkills: d.requiredSkills ?? [],
            preferredSkills: d.preferredSkills ?? [],
            minExperienceYears: d.minExperienceYears ?? null,
            minEducationLevel: d.minEducationLevel ?? "NONE",
          });
        }
      } catch {
        toast.error("Failed to load scoring criteria");
      } finally {
        setLoading(false);
      }
    }

    void load();
  }, [jobId]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-48 animate-pulse rounded bg-muted" />
        <div className="h-10 w-64 animate-pulse rounded bg-muted" />
        <div className="h-64 animate-pulse rounded bg-muted" />
      </div>
    );
  }

  return <ScoringCriteriaForm jobId={jobId} jobTitle={jobTitle} initial={initial} />;
}
