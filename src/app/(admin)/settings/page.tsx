"use client";

import { useEffect, useState } from "react";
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
// Types
// ---------------------------------------------------------------------------

interface InitialSettings {
  name: string;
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

function toFormState(s: InitialSettings): FormState {
  return {
    name: s.name,
    calendlyUrl: s.calendlyUrl,
    smtpHost: s.smtpHost,
    smtpPort: s.smtpPort !== null ? String(s.smtpPort) : "",
    smtpUser: s.smtpUser,
    smtpPass: "",
    smtpFromName: s.smtpFromName,
    smtpFromEmail: s.smtpFromEmail,
  };
}

function checkDirty(form: FormState, initial: InitialSettings): boolean {
  if (form.name !== initial.name) return true;
  if (form.calendlyUrl !== initial.calendlyUrl) return true;
  if (form.smtpHost !== initial.smtpHost) return true;
  const portNum = form.smtpPort.trim() !== "" ? parseInt(form.smtpPort, 10) : null;
  if (portNum !== initial.smtpPort) return true;
  if (form.smtpUser !== initial.smtpUser) return true;
  if (form.smtpPass !== "") return true; // any password entry = dirty
  if (form.smtpFromName !== initial.smtpFromName) return true;
  if (form.smtpFromEmail !== initial.smtpFromEmail) return true;
  return false;
}

// ---------------------------------------------------------------------------
// SettingsForm — interactive client component
// ---------------------------------------------------------------------------

interface SettingsFormProps {
  initial: InitialSettings;
}

function SettingsForm({ initial: initialProp }: SettingsFormProps) {
  const [initial, setInitial] = useState<InitialSettings>(initialProp);
  const [form, setForm] = useState<FormState>(toFormState(initialProp));
  const [saving, setSaving] = useState(false);

  const isDirty = checkDirty(form, initial);

  function set(field: keyof FormState, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isDirty || saving) return;
    setSaving(true);

    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name || null,
          calendlyUrl: form.calendlyUrl || null,
          smtpHost: form.smtpHost || null,
          smtpPort:
            form.smtpPort.trim() !== "" ? parseInt(form.smtpPort, 10) : null,
          smtpUser: form.smtpUser || null,
          smtpPass: form.smtpPass, // empty string = server leaves existing unchanged
          smtpFromName: form.smtpFromName || null,
          smtpFromEmail: form.smtpFromEmail || null,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as {
          error?: { message?: string };
        };
        throw new Error(
          body?.error?.message ?? `Request failed (${res.status})`
        );
      }

      // Update baseline so dirty tracking resets
      const newInitial: InitialSettings = {
        name: form.name,
        calendlyUrl: form.calendlyUrl,
        smtpHost: form.smtpHost,
        smtpPort:
          form.smtpPort.trim() !== "" ? parseInt(form.smtpPort, 10) : null,
        smtpUser: form.smtpUser,
        smtpPassSet: initial.smtpPassSet || form.smtpPass.length > 0,
        smtpFromName: form.smtpFromName,
        smtpFromEmail: form.smtpFromEmail,
      };
      setInitial(newInitial);
      setForm((prev) => ({ ...prev, smtpPass: "" })); // clear password after save

      toast.success("Settings saved");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to save settings"
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* ── Organization ────────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Organization</CardTitle>
          <CardDescription>Basic information about your organization.</CardDescription>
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

          <div className="space-y-1.5">
            <Label htmlFor="calendlyUrl">Calendly URL</Label>
            <Input
              id="calendlyUrl"
              type="url"
              value={form.calendlyUrl}
              onChange={(e) => set("calendlyUrl", e.target.value)}
              placeholder="https://calendly.com/username"
            />
          </div>
        </CardContent>
      </Card>

      {/* ── SMTP ────────────────────────────────────────────────────────── */}
      <Card>
        <CardHeader>
          <CardTitle>Email (SMTP)</CardTitle>
          <CardDescription>
            Outbound email server used to send notifications and interview
            invites to candidates.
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

      {/* ── Actions ─────────────────────────────────────────────────────── */}
      <div className="flex justify-end">
        <Button type="submit" disabled={!isDirty || saving}>
          {saving ? "Saving…" : "Save settings"}
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Page — fetches settings from the API, then renders SettingsForm
// ---------------------------------------------------------------------------

export default function SettingsPage() {
  const [settings, setSettings] = useState<InitialSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load settings (${res.status})`);
        return res.json() as Promise<{ data: {
          name?: string | null;
          calendlyUrl?: string | null;
          smtpHost?: string | null;
          smtpPort?: number | null;
          smtpUser?: string | null;
          smtpPass?: string | null;
          smtpFromName?: string | null;
          smtpFromEmail?: string | null;
        } }>;
      })
      .then(({ data: s }) => {
        setSettings({
          name: s.name ?? "Zer0-ATS",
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
          Configure your organization and email settings.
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
