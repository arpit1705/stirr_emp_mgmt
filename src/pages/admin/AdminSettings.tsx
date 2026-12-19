import { useState } from "react";
import { useClient, useAuth } from "@/app/AuthContext";
import { useAsync, errorMessage } from "@/app/useAsync";
import { Banner, Button, Card, Field, Select, Spinner, TextInput } from "@/components/ui";
import type { CafeSettings } from "@/lib/data/dto";

const TIME_ZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "America/New_York", "America/Los_Angeles", "UTC"];

export default function AdminSettings() {
  const { client, ctx } = useClient();
  const { refresh } = useAuth();
  const settings = useAsync(() => client.getSettings(ctx), []);
  const audit = useAsync(() => client.getAuditLog(ctx), []);
  const [draft, setDraft] = useState<CafeSettings | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const current = draft ?? settings.data;

  async function save() {
    if (!current) return;
    setBusy(true);
    setMsg(null);
    setError(null);
    try {
      await client.updateSettings(ctx, {
        name: current.name,
        timeZone: current.timeZone,
        locationRecordingEnabled: current.locationRecordingEnabled,
        requireSelfie: current.requireSelfie,
      });
      setMsg("Settings saved. Changes are audited.");
      setDraft(null);
      settings.reload();
      audit.reload();
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (settings.loading) return <Spinner />;
  if (!current) return <Banner tone="error">{settings.error ?? "Could not load settings."}</Banner>;

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight text-stone-900">Settings</h1>
      {msg && <Banner tone="success">{msg}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}

      <Card>
        <div className="space-y-4">
          <Field label="Café name">
            <TextInput value={current.name} onChange={(e) => setDraft({ ...current, name: e.target.value })} />
          </Field>
          <Field label="Time zone">
            <Select value={current.timeZone} onChange={(e) => setDraft({ ...current, timeZone: e.target.value })}>
              {TIME_ZONES.map((tz) => <option key={tz} value={tz}>{tz}</option>)}
            </Select>
          </Field>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-stone-200 bg-stone-50/60 px-3 text-sm font-medium text-stone-700 transition hover:border-brand-200 hover:bg-brand-50/40">
            <input type="checkbox" checked={current.requireSelfie} onChange={(e) => setDraft({ ...current, requireSelfie: e.target.checked })} className="h-5 w-5 shrink-0" />
            Require a selfie on each punch
          </label>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-stone-200 bg-stone-50/60 px-3 text-sm font-medium text-stone-700 transition hover:border-brand-200 hover:bg-brand-50/40">
            <input type="checkbox" checked={current.locationRecordingEnabled} onChange={(e) => setDraft({ ...current, locationRecordingEnabled: e.target.checked })} className="h-5 w-5 shrink-0" />
            Record device location with punches (when available)
          </label>
          <p className="text-xs text-stone-500">
            When location recording is off, the permission prompt is skipped and no coordinates are stored. The app never
            compares coordinates to a boundary or blocks punches by distance.
          </p>
          <Button className="w-full sm:w-auto" onClick={save} disabled={busy || !draft}>Save settings</Button>
        </div>
      </Card>

      <Card>
        <h2 className="mb-2 text-lg font-bold tracking-tight text-stone-900">Audit log</h2>
        {audit.loading ? (
          <Spinner />
        ) : (
          <div className="max-h-96 overflow-y-auto text-sm">
            {audit.data?.length ? (
              <ul className="divide-y divide-stone-100">
                {audit.data.map((a) => (
                  <li key={a.id} className="py-2.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-xs font-semibold tabular-nums text-stone-500">{new Date(a.createdAt).toLocaleString()}</span>
                      <span className="rounded-md bg-brand-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-brand-800 ring-1 ring-inset ring-brand-600/15">{a.action}</span>
                    </div>
                    <p className="break-words text-stone-700">{a.detail}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-stone-500">No audit entries yet.</p>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
