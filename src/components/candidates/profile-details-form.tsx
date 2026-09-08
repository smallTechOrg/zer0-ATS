"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Lock, RefreshCw, Upload, Plus, Trash2 } from "lucide-react";
import {
  PRIORITIES,
  EXPERIENCE_LEVELS,
  type NotableProject,
} from "@/types/prisma-json";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RecruiterFieldsValues {
  priority: string | null;
  /** ISO date (yyyy-mm-dd) or null. */
  nextFollowUpDate: string | null;
  recruiterNotes: string | null;
}

export interface ProfileDetailsValues {
  currentEmployer: string | null;
  currentTitle: string | null;
  totalExperienceYears: number | null;
  relevantExperienceYears: number | null;
  experienceLevel: string | null;
  degree: string | null;
  fieldOfStudy: string | null;
  institution: string | null;
  graduationYear: number | null;
  cgpa: string | null;
  programmingLanguages: string[];
  frameworksTools: string[];
  certifications: string[];
  notableProjects: NotableProject[];
}

interface ProfileDetailsFormProps {
  candidateId: string;
  hasProfile: boolean;
  hasResumeText: boolean;
  recruiter: RecruiterFieldsValues;
  profile: ProfileDetailsValues;
  adminEditedFields: string[];
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const SELECT_CLASS =
  "w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

const EXPERIENCE_LEVEL_LABELS: Record<(typeof EXPERIENCE_LEVELS)[number], string> = {
  FRESHER: "Fresher",
  ENTRY_LEVEL: "Entry Level",
  MID_LEVEL: "Mid Level",
  SENIOR: "Senior",
  LEAD: "Lead",
};

function tagsToText(tags: string[]): string {
  return tags.join(", ");
}

function textToTags(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(",")) {
    const t = raw.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

function strOrNull(s: string): string | null {
  const t = s.trim();
  return t === "" ? null : t;
}

function numOrNull(s: string): number | null {
  const t = s.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function isEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Editable string form of the profile (what the inputs bind to). */
interface ProfileDraft {
  currentEmployer: string;
  currentTitle: string;
  totalExperienceYears: string;
  relevantExperienceYears: string;
  experienceLevel: string;
  degree: string;
  fieldOfStudy: string;
  institution: string;
  graduationYear: string;
  cgpa: string;
  programmingLanguages: string;
  frameworksTools: string;
  certifications: string;
  notableProjects: { name: string; description: string; url: string }[];
}

function toDraft(p: ProfileDetailsValues): ProfileDraft {
  return {
    currentEmployer: p.currentEmployer ?? "",
    currentTitle: p.currentTitle ?? "",
    totalExperienceYears: p.totalExperienceYears == null ? "" : String(p.totalExperienceYears),
    relevantExperienceYears: p.relevantExperienceYears == null ? "" : String(p.relevantExperienceYears),
    experienceLevel: p.experienceLevel ?? "",
    degree: p.degree ?? "",
    fieldOfStudy: p.fieldOfStudy ?? "",
    institution: p.institution ?? "",
    graduationYear: p.graduationYear == null ? "" : String(p.graduationYear),
    cgpa: p.cgpa ?? "",
    programmingLanguages: tagsToText(p.programmingLanguages),
    frameworksTools: tagsToText(p.frameworksTools),
    certifications: tagsToText(p.certifications),
    notableProjects: p.notableProjects.map((np) => ({
      name: np.name ?? "",
      description: np.description ?? "",
      url: np.url ?? "",
    })),
  };
}

/** Convert the draft back into API-shaped values. */
function fromDraft(d: ProfileDraft): ProfileDetailsValues {
  return {
    currentEmployer: strOrNull(d.currentEmployer),
    currentTitle: strOrNull(d.currentTitle),
    totalExperienceYears: numOrNull(d.totalExperienceYears),
    relevantExperienceYears: numOrNull(d.relevantExperienceYears),
    experienceLevel: strOrNull(d.experienceLevel),
    degree: strOrNull(d.degree),
    fieldOfStudy: strOrNull(d.fieldOfStudy),
    institution: strOrNull(d.institution),
    graduationYear: numOrNull(d.graduationYear),
    cgpa: strOrNull(d.cgpa),
    programmingLanguages: textToTags(d.programmingLanguages),
    frameworksTools: textToTags(d.frameworksTools),
    certifications: textToTags(d.certifications),
    notableProjects: d.notableProjects
      .filter((np) => np.name.trim() !== "")
      .map((np) => ({
        name: np.name.trim(),
        description: strOrNull(np.description),
        url: strOrNull(np.url),
      })),
  };
}

// ─── Component ────────────────────────────────────────────────────────────────

export function ProfileDetailsForm({
  candidateId,
  hasProfile,
  hasResumeText,
  recruiter,
  profile,
  adminEditedFields,
}: ProfileDetailsFormProps) {
  const router = useRouter();

  // Recruiter fields (person-level; auto-save on blur)
  const [priority, setPriority] = useState(recruiter.priority ?? "");
  const [nextFollowUpDate, setNextFollowUpDate] = useState(recruiter.nextFollowUpDate ?? "");
  const [recruiterNotes, setRecruiterNotes] = useState(recruiter.recruiterNotes ?? "");
  const savedRecruiter = useRef<RecruiterFieldsValues>({
    priority: recruiter.priority ?? null,
    nextFollowUpDate: recruiter.nextFollowUpDate ?? null,
    recruiterNotes: recruiter.recruiterNotes ?? null,
  });

  // Profile details (Save button)
  const [draft, setDraft] = useState<ProfileDraft>(() => toDraft(profile));
  const [saving, setSaving] = useState(false);
  const [reparsing, setReparsing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [forceOpen, setForceOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const busy = saving || reparsing || uploading;
  const edited = new Set(adminEditedFields);

  // ── Recruiter fields ──────────────────────────────────────────────────────

  async function saveRecruiterField(key: keyof RecruiterFieldsValues, value: string | null) {
    const normalised = value === "" ? null : value;
    if (savedRecruiter.current[key] === normalised) return;

    let payload: Record<string, unknown>;
    if (key === "nextFollowUpDate") {
      payload = { nextFollowUpDate: normalised ? new Date(`${normalised}T00:00:00.000Z`).toISOString() : null };
    } else {
      payload = { [key]: normalised };
    }

    try {
      const res = await fetch(`/api/candidates/${candidateId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error?.message ?? "Failed to save");
        return;
      }
      savedRecruiter.current = { ...savedRecruiter.current, [key]: normalised };
      toast.success("Saved");
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    }
  }

  // ── Profile details ───────────────────────────────────────────────────────

  function setField<K extends keyof ProfileDraft>(key: K, value: ProfileDraft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  function updateProject(index: number, patch: Partial<ProfileDraft["notableProjects"][number]>) {
    setDraft((prev) => ({
      ...prev,
      notableProjects: prev.notableProjects.map((p, i) => (i === index ? { ...p, ...patch } : p)),
    }));
  }

  function addProject() {
    setDraft((prev) => ({
      ...prev,
      notableProjects: [...prev.notableProjects, { name: "", description: "", url: "" }],
    }));
  }

  function removeProject(index: number) {
    setDraft((prev) => ({
      ...prev,
      notableProjects: prev.notableProjects.filter((_, i) => i !== index),
    }));
  }

  async function saveProfile() {
    const next = fromDraft(draft);
    const changed: Record<string, unknown> = {};
    for (const key of Object.keys(next) as (keyof ProfileDetailsValues)[]) {
      if (!isEqual(next[key], profile[key])) {
        // totalExperienceYears is non-nullable in the API (0–60); send 0 when cleared.
        changed[key] = key === "totalExperienceYears" && next[key] == null ? 0 : next[key];
      }
    }
    if (Object.keys(changed).length === 0) {
      toast.info("No changes to save");
      return;
    }
    if (
      typeof changed.graduationYear === "number" &&
      (changed.graduationYear < 1950 || changed.graduationYear > 2100)
    ) {
      toast.error("Graduation year must be between 1950 and 2100");
      return;
    }
    if (
      typeof changed.totalExperienceYears === "number" &&
      (changed.totalExperienceYears < 0 || changed.totalExperienceYears > 60)
    ) {
      toast.error("Total experience must be between 0 and 60 years");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/candidates/${candidateId}/profile`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changed),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error?.message ?? "Failed to save profile");
        return;
      }
      toast.success(`Profile saved (${Object.keys(changed).length} field${Object.keys(changed).length === 1 ? "" : "s"})`);
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setSaving(false);
    }
  }

  async function reparse(force: boolean) {
    setReparsing(true);
    try {
      const res = await fetch(`/api/candidates/${candidateId}/reparse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error?.message ?? "Re-parse failed");
        return;
      }
      const rescored = json.data?.rescored ?? 0;
      toast.success(
        force
          ? `Resume re-parsed — your edits were overwritten; ${rescored} application(s) re-scored`
          : `Resume re-parsed; ${rescored} application(s) re-scored`,
      );
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setReparsing(false);
      setForceOpen(false);
    }
  }

  async function uploadResume(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast.error("File must be under 10 MB");
      return;
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("resume", file);
      const res = await fetch(`/api/candidates/${candidateId}/resume`, { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error?.message ?? "Upload failed");
        return;
      }
      toast.success("Resume replaced — profile re-parsed and applications re-scored");
      router.refresh();
    } catch {
      toast.error("An unexpected error occurred");
    } finally {
      setUploading(false);
    }
  }

  // ── Render helpers ────────────────────────────────────────────────────────

  function FieldLabel({ htmlFor, field, children }: { htmlFor: string; field: keyof ProfileDetailsValues; children: React.ReactNode }) {
    return (
      <Label htmlFor={htmlFor} className="flex items-center gap-1">
        {children}
        {edited.has(field) && (
          <Lock
            className="h-3 w-3 text-muted-foreground"
            aria-label="Edited by you — AI re-parse won't overwrite"
          >
            <title>Edited by you — AI re-parse won&apos;t overwrite</title>
          </Lock>
        )}
      </Label>
    );
  }

  return (
    <>
      {/* Recruiter fields */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recruiter fields</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="priority">Priority</Label>
              <select
                id="priority"
                className={SELECT_CLASS}
                value={priority}
                onChange={(e) => {
                  setPriority(e.target.value);
                  void saveRecruiterField("priority", e.target.value);
                }}
              >
                <option value="">— None —</option>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p.charAt(0) + p.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="nextFollowUpDate">Next follow-up date</Label>
              <Input
                id="nextFollowUpDate"
                type="date"
                value={nextFollowUpDate}
                onChange={(e) => setNextFollowUpDate(e.target.value)}
                onBlur={() => void saveRecruiterField("nextFollowUpDate", nextFollowUpDate)}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="recruiterNotes">Recruiter notes (candidate)</Label>
            <Textarea
              id="recruiterNotes"
              rows={3}
              value={recruiterNotes}
              onChange={(e) => setRecruiterNotes(e.target.value)}
              onBlur={() => void saveRecruiterField("recruiterNotes", recruiterNotes)}
              placeholder="Person-level notes — saved automatically when you leave the field"
            />
          </div>
        </CardContent>
      </Card>

      {/* Profile details */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Profile details</CardTitle>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => void reparse(false)}
                disabled={busy || !hasResumeText}
                title={hasResumeText ? "Re-run AI parse; keeps fields you edited" : "No resume text stored — upload a resume first"}
              >
                <RefreshCw className={`h-4 w-4 mr-1 ${reparsing ? "animate-spin" : ""}`} />
                Re-parse resume
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setForceOpen(true)}
                disabled={busy || !hasResumeText}
                title={hasResumeText ? "Re-run AI parse and overwrite every field, including your edits" : "No resume text stored — upload a resume first"}
              >
                Re-parse (overwrite my edits)
              </Button>
              <Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()} disabled={busy}>
                <Upload className="h-4 w-4 mr-1" />
                {uploading ? "Uploading..." : "Upload new resume"}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden"
                onChange={(e) => void uploadResume(e)}
              />
            </div>
          </div>
          {!hasProfile && (
            <p className="text-xs text-muted-foreground mt-2">
              Resume not yet parsed. Fill in the fields below and save to create the profile manually.
            </p>
          )}
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <FieldLabel htmlFor="currentEmployer" field="currentEmployer">Current employer</FieldLabel>
              <Input id="currentEmployer" value={draft.currentEmployer} onChange={(e) => setField("currentEmployer", e.target.value)} />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="currentTitle" field="currentTitle">Current title</FieldLabel>
              <Input id="currentTitle" value={draft.currentTitle} onChange={(e) => setField("currentTitle", e.target.value)} />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="totalExperienceYears" field="totalExperienceYears">Total experience (yrs)</FieldLabel>
              <Input id="totalExperienceYears" type="number" min={0} max={60} step="0.5" value={draft.totalExperienceYears} onChange={(e) => setField("totalExperienceYears", e.target.value)} />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="relevantExperienceYears" field="relevantExperienceYears">Relevant experience (yrs)</FieldLabel>
              <Input id="relevantExperienceYears" type="number" min={0} max={60} step="0.5" value={draft.relevantExperienceYears} onChange={(e) => setField("relevantExperienceYears", e.target.value)} />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="experienceLevel" field="experienceLevel">Experience level</FieldLabel>
              <select id="experienceLevel" className={SELECT_CLASS} value={draft.experienceLevel} onChange={(e) => setField("experienceLevel", e.target.value)}>
                <option value="">— Not set —</option>
                {EXPERIENCE_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>{EXPERIENCE_LEVEL_LABELS[lvl]}</option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="degree" field="degree">Highest degree</FieldLabel>
              <Input id="degree" value={draft.degree} onChange={(e) => setField("degree", e.target.value)} placeholder="B.Tech, M.Sc, ..." />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="fieldOfStudy" field="fieldOfStudy">Field of study</FieldLabel>
              <Input id="fieldOfStudy" value={draft.fieldOfStudy} onChange={(e) => setField("fieldOfStudy", e.target.value)} />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="institution" field="institution">Institution</FieldLabel>
              <Input id="institution" value={draft.institution} onChange={(e) => setField("institution", e.target.value)} />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="graduationYear" field="graduationYear">Graduation year</FieldLabel>
              <Input id="graduationYear" type="number" min={1950} max={2100} value={draft.graduationYear} onChange={(e) => setField("graduationYear", e.target.value)} />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="cgpa" field="cgpa">CGPA / Percentage</FieldLabel>
              <Input id="cgpa" value={draft.cgpa} onChange={(e) => setField("cgpa", e.target.value)} placeholder="8.4 CGPA or 82%" />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4">
            <div className="space-y-2">
              <FieldLabel htmlFor="programmingLanguages" field="programmingLanguages">Programming languages</FieldLabel>
              <Input id="programmingLanguages" value={draft.programmingLanguages} onChange={(e) => setField("programmingLanguages", e.target.value)} placeholder="Comma-separated: Python, TypeScript, Go" />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="frameworksTools" field="frameworksTools">Frameworks &amp; tools</FieldLabel>
              <Input id="frameworksTools" value={draft.frameworksTools} onChange={(e) => setField("frameworksTools", e.target.value)} placeholder="Comma-separated: PyTorch, LangChain, Docker" />
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="certifications" field="certifications">Certifications</FieldLabel>
              <Input id="certifications" value={draft.certifications} onChange={(e) => setField("certifications", e.target.value)} placeholder="Comma-separated" />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <FieldLabel htmlFor="notableProjects" field="notableProjects">Notable projects</FieldLabel>
              <Button type="button" size="sm" variant="ghost" onClick={addProject}>
                <Plus className="h-4 w-4 mr-1" />
                Add project
              </Button>
            </div>
            {draft.notableProjects.length === 0 ? (
              <p className="text-sm text-muted-foreground">No projects listed.</p>
            ) : (
              <div className="space-y-3" id="notableProjects">
                {draft.notableProjects.map((p, i) => (
                  <div key={i} className="rounded-md border p-3 space-y-2">
                    <div className="flex gap-2">
                      <Input
                        value={p.name}
                        onChange={(e) => updateProject(i, { name: e.target.value })}
                        placeholder="Project name"
                        aria-label={`Project ${i + 1} name`}
                      />
                      <Button type="button" size="sm" variant="ghost" onClick={() => removeProject(i)} aria-label="Remove project">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                    <Textarea
                      rows={2}
                      value={p.description}
                      onChange={(e) => updateProject(i, { description: e.target.value })}
                      placeholder="Description"
                      aria-label={`Project ${i + 1} description`}
                    />
                    <Input
                      type="url"
                      value={p.url}
                      onChange={(e) => updateProject(i, { url: e.target.value })}
                      placeholder="https://..."
                      aria-label={`Project ${i + 1} URL`}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 pt-2">
            <Button onClick={() => void saveProfile()} disabled={busy}>
              {saving ? "Saving..." : "Save"}
            </Button>
            <span className="text-xs text-muted-foreground flex items-center gap-1">
              <Lock className="h-3 w-3" /> = edited by you; AI re-parse won&apos;t overwrite
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Force re-parse confirm */}
      <Dialog open={forceOpen} onOpenChange={(open) => !reparsing && setForceOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Overwrite your edits?</DialogTitle>
            <DialogDescription>
              This re-runs the AI parse from the stored resume text and replaces every profile field,
              including the {adminEditedFields.length} field{adminEditedFields.length === 1 ? "" : "s"} you
              edited manually. All applications will be re-scored. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setForceOpen(false)} disabled={reparsing}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void reparse(true)} disabled={reparsing}>
              {reparsing ? "Re-parsing..." : "Overwrite and re-parse"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
