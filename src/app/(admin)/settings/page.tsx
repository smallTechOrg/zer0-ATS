"use client";

import { useEffect, useState } from "react";
import { Construction } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "Asia/Singapore",
  "Australia/Sydney",
] as const;

const OTHER = "__other__";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface InitialSettings {
  name: string;
  timezone: string;
  autoSendScreeningOnCreate: boolean;
  calendlyUrl: string;
  smtpHost: string;
  smtpPort: number | null;
  smtpUser: string;
  smtpPassSet: boolean; // true when the server has a saved password
  smtpFromName: string;
  smtpFromEmail: string;
}

interface FormState {
  name: string;
  /** One of COMMON_TIMEZONES or OTHER. */
  timezoneChoice: string;
  /** Free-text zone used when timezoneChoice === OTHER. */
  timezoneOther: string;
  autoSendScreeningOnCreate: boolean;
  calendlyUrl: string;
  smtpHost: string;
  smtpPort: string; // kept as string while editing the number input
  smtpUser: string;
  smtpPass: string; // empty = keep existing; non-empty = change
  smtpFromName: string;
  smtpFromEmail: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isCommonZone(tz: string): boolean {
  return (COMMON_TIMEZONES as readonly string[]).includes(tz);
}

function toFormState(s: InitialSettings): FormState {
  const common = isCommonZone(s.timezone);
  return {
    name: s.name,
    timezoneChoice: common ? s.timezone : OTHER,
    timezoneOther: common ? "" : s.timezone,
    autoSendScreeningOnCreate: s.autoSendScreeningOnCreate,
    calendlyUrl: s.calendlyUrl,
    smtpHost: s.smtpHost,
    smtpPort: s.smtpPort !== null ? String(s.smtpPort) : "",
    smtpUser: s.smtpUser,
    smtpPass: "",
    smtpFromName: s.smtpFromName,
    smtpFromEmail: s.smtpFromEmail,
  };
}

function effectiveTimezone(form: FormState): string {
  return form.timezoneChoice === OTHER ? form.timezoneOther.trim() : form.timezoneChoice;
}

function portOf(form: FormState): number | null {
  return form.smtpPort.trim() !== "" ? parseInt(form.smtpPort, 10) : null;
}

function checkDirty(form: FormState, initial: InitialSettings): boolean {
  if (form.name !== initial.name) return true;
  if (effectiveTimezone(form) !== initial.timezone) return true;
  if (form.autoSendScreeningOnCreate !== initial.autoSendScreeningOnCreate) return true;
  if (form.calendlyUrl !== initial.calendlyUrl) return true;
  if (form.smtpHost !== initial.smtpHost) return true;
  if (portOf(form) !== initial.smtpPort) return true;
  if (form.smtpUser !== initial.smtpUser) return true;
  if (form.smtpPass !== "") return true; // any password entry = dirty
  if (form.smtpFromName !== initial.smtpFromName) return true;
  if (form.smtpFromEmail !== initial.smtpFromEmail) return true;
  return false;
}

// ---------------------------------------------------------------------------
// SettingsForm — interactive client component
// ---------------------------------------------------------------------------

function SettingsForm({ initial: initialProp }: { initial: InitialSettings }) {
  const [initial, setInitial] = useState<InitialSettings>(initialProp);
  const [form, setForm] = useState<FormState>(toFormState(initialProp));
  const [saving, setSaving] = useState(false);

  const isDirty = checkDirty(form, initial);
  const timezone = effectiveTimezone(form);
  const timezoneMissing = form.timezoneChoice === OTHER && timezone === "";

  function set<K extends keyof FormState>(field: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isDirty || saving) return;
    if (timezoneMissing) {
      toast.error("Enter an IANA timezone (e.g. Asia/Dubai) or pick one from the list.");
      return;
    }
    setSaving(true);

    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name || undefined,
          timezone,
          autoSendScreeningOnCreate: form.autoSendScreeningOnCreate,
          calendlyUrl: form.calendlyUrl || null,
          smtpHost: form.smtpHost || null,
          smtpPort: portOf(form),
          smtpUser: form.smtpUser || null,
          smtpPass: form.smtpPass, // empty string = server leaves existing unchanged
          smtpFromName: form.smtpFromName || null,
          smtpFromEmail: form.smtpFromEmail || null,
        }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
      }

      // Update baseline so dirty tracking resets
      setInitial({
        name: form.name,
        timezone,
        autoSendScreeningOnCreate: form.autoSendScreeningOnCreate,
        calendlyUrl: form.calendlyUrl,
        smtpHost: form.smtpHost,
        smtpPort: portOf(form),
        smtpUser: form.smtpUser,
        smtpPassSet: initial.smtpPassSet || form.smtpPass.length > 0,
        smtpFromName: form.smtpFromName,
        smtpFromEmail: form.smtpFromEmail,
      });
      setForm((prev) => ({ ...prev, smtpPass: "" })); // clear password after save

      toast.success("Settings saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* ── General ─────────────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>General</CardTitle>
          <CardDescription>Organization name and the timezone used for interview times in emails.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="name">Organization Name</Label>
            <Input
              id="name"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              placeholder="Zer0-ATS"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="timezone">Timezone</Label>
              <select
                id="timezone"
                className={SELECT_CLASS}
                value={form.timezoneChoice}
                onChange={(e) => set("timezoneChoice", e.target.value)}
              >
                {COMMON_TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
                <option value={OTHER}>Other…</option>
              </select>
            </div>
            {form.timezoneChoice === OTHER ? (
              <div className="space-y-1.5">
                <Label htmlFor="timezoneOther">IANA timezone</Label>
                <Input
                  id="timezoneOther"
                  value={form.timezoneOther}
                  onChange={(e) => set("timezoneOther", e.target.value)}
                  placeholder="e.g. Asia/Dubai"
                  aria-invalid={timezoneMissing}
                />
                <p className="text-xs text-muted-foreground">
                  Must be a valid IANA zone name; unknown zones are rejected on save.
                </p>
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* ── Process ─────────────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Process</CardTitle>
          <CardDescription>How screening emails go out and where candidates book interviews.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-start gap-3">
            <input
              id="autoSendScreeningOnCreate"
              type="checkbox"
              role="switch"
              aria-checked={form.autoSendScreeningOnCreate}
              className="mt-1 h-4 w-4 rounded border-input accent-primary"
              checked={form.autoSendScreeningOnCreate}
              onChange={(e) => set("autoSendScreeningOnCreate", e.target.checked)}
            />
            <div className="space-y-0.5">
              <Label htmlFor="autoSendScreeningOnCreate" className="cursor-pointer">
                Send screening email automatically when a candidate is created
              </Label>
              <p className="text-xs text-muted-foreground">
                When off, send screening emails in batches from the job page.
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="calendlyUrl">Default Calendly URL</Label>
            <Input
              id="calendlyUrl"
              type="url"
              value={form.calendlyUrl}
              onChange={(e) => set("calendlyUrl", e.target.value)}
              placeholder="https://calendly.com/your-org/interview"
            />
            <p className="text-xs text-muted-foreground">
              Used as {"{{calendly_link}}"} in shortlist emails when a job has no Calendly URL of its own.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* ── SMTP ────────────────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Email (SMTP)</CardTitle>
          <CardDescription>
            Outbound email server used to send screening, shortlist, reminder and rejection emails to candidates.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-3 gap-4">
            <div className="col-span-2 space-y-1.5">
              <Label htmlFor="smtpHost">SMTP Host</Label>
              <Input
                id="smtpHost"
                value={form.smtpHost}
                onChange={(e) => set("smtpHost", e.target.value)}
                placeholder="smtp.gmail.com"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="smtpPort">Port</Label>
              <Input
                id="smtpPort"
                type="number"
                min={1}
                max={65535}
                value={form.smtpPort}
                onChange={(e) => set("smtpPort", e.target.value)}
                placeholder="587"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="smtpUser">SMTP Username</Label>
            <Input
              id="smtpUser"
              type="email"
              value={form.smtpUser}
              onChange={(e) => set("smtpUser", e.target.value)}
              placeholder="you@example.com"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="smtpPass">
              SMTP Password
              {initial.smtpPassSet && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  Leave blank to keep existing password
                </span>
              )}
            </Label>
            <Input
              id="smtpPass"
              type="password"
              value={form.smtpPass}
              onChange={(e) => set("smtpPass", e.target.value)}
              placeholder={initial.smtpPassSet ? "••••" : ""}
              autoComplete="new-password"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="smtpFromName">From Name</Label>
              <Input
                id="smtpFromName"
                value={form.smtpFromName}
                onChange={(e) => set("smtpFromName", e.target.value)}
                placeholder="Zer0-ATS"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="smtpFromEmail">From Email</Label>
              <Input
                id="smtpFromEmail"
                type="email"
                value={form.smtpFromEmail}
                onChange={(e) => set("smtpFromEmail", e.target.value)}
                placeholder="no-reply@example.com"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── Google Workspace (Phase 5 stub) ─────────────────────────────── */}
      <Card className="border-dashed">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Construction className="h-4 w-4 text-muted-foreground" aria-hidden />
            <span className="font-bold">Google Workspace</span>
            <span className="font-normal text-muted-foreground">— Available in Phase 5</span>
          </CardTitle>
          <CardDescription>
            Connecting the Google account, linking the Hiring root folder and syncing tracker sheets arrive in Phase 5.
            Nothing here is functional yet.
          </CardDescription>
        </CardHeader>
      </Card>

      {/* ── Actions ─────────────────────────────────────────────────────── */}
      <div className="flex justify-end">
        <Button type="submit" disabled={!isDirty || saving || timezoneMissing}>
          {saving ? "Saving…" : "Save Settings"}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Page — fetches settings from the API, then renders SettingsForm
// ---------------------------------------------------------------------------

interface SettingsResponse {
  data: {
    name?: string | null;
    timezone?: string | null;
    autoSendScreeningOnCreate?: boolean | null;
    calendlyUrl?: string | null;
    smtpHost?: string | null;
    smtpPort?: number | null;
    smtpUser?: string | null;
    smtpPass?: string | null;
    smtpFromName?: string | null;
    smtpFromEmail?: string | null;
  };
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<InitialSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load settings (${res.status})`);
        return res.json() as Promise<SettingsResponse>;
      })
      .then(({ data: s }) => {
        setSettings({
          name: s.name ?? "Zer0-ATS",
          timezone: s.timezone ?? "Asia/Kolkata",
          autoSendScreeningOnCreate: s.autoSendScreeningOnCreate ?? false,
          calendlyUrl: s.calendlyUrl ?? "",
          smtpHost: s.smtpHost ?? "",
          smtpPort: s.smtpPort ?? null,
          smtpUser: s.smtpUser ?? "",
          smtpPassSet: s.smtpPass === "••••",
          smtpFromName: s.smtpFromName ?? "",
          smtpFromEmail: s.smtpFromEmail ?? "",
        });
      })
      .catch((e: unknown) => {
        setLoadError(e instanceof Error ? e.message : "Failed to load settings");
      });
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-muted-foreground text-sm mt-1">
          Configure your organization, hiring process and email settings.
        </p>
      </div>

      {loadError ? (
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-destructive">{loadError}</p>
          </CardContent>
        </Card>
      ) : settings === null ? (
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">Loading settings…</p>
          </CardContent>
        </Card>
      ) : (
        <SettingsForm initial={settings} />
      )}
    </div>
  );
}
