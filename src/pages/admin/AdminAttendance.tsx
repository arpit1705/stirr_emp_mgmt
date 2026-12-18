import { useState } from "react";
import { useClient } from "@/app/AuthContext";
import { useAsync, errorMessage } from "@/app/useAsync";
import { Banner, Button, Card, Field, Select, Spinner, StatusBadge, TextInput } from "@/components/ui";
import { addDays, todayLocalDate } from "@/lib/domain/time";
import type { AttendanceRow, AttendanceStatus, AdjustmentChange } from "@/lib/data/dto";

const STATUS_OPTIONS: { value: AttendanceStatus | ""; label: string }[] = [
  { value: "", label: "All statuses" },
  { value: "present", label: "Present" },
  { value: "absent", label: "Absent" },
  { value: "missing-exit", label: "Missing exit" },
  { value: "working", label: "Working" },
  { value: "on-leave", label: "On leave" },
  { value: "weekly-off", label: "Weekly off" },
];

const LABELS: Record<AttendanceStatus, string> = {
  upcoming: "Upcoming", "awaiting-entry": "Awaiting entry", absent: "Absent", working: "Working",
  "missing-exit": "Missing exit", present: "Present", "weekly-off": "Weekly off", "on-leave": "On leave", unscheduled: "Unscheduled",
};

export default function AdminAttendance() {
  const { client, ctx } = useClient();
  const [from, setFrom] = useState(addDays(todayLocalDate("UTC"), -7));
  const [to, setTo] = useState(todayLocalDate("UTC"));
  const [status, setStatus] = useState<AttendanceStatus | "">("");
  const rows = useAsync(
    () => client.getAttendance(ctx, { from, to, status: status || undefined }),
    [from, to, status]
  );
  const [correcting, setCorrecting] = useState<AttendanceRow | null>(null);
  const [evidenceMsg, setEvidenceMsg] = useState<string | null>(null);

  async function viewEvidence(evidenceId: string) {
    setEvidenceMsg(null);
    try {
      const res = await client.requestEvidenceAccess(ctx, evidenceId);
      const url = `${location.origin}/evidence/${res.accessToken}`;
      window.open(url, "_blank");
      setEvidenceMsg(`Expiring link opened. It is valid once until ${new Date(res.expiresAt).toLocaleTimeString()}.`);
    } catch (err) {
      setEvidenceMsg(errorMessage(err));
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-900">Attendance</h1>

      <Card>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="From"><TextInput type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To"><TextInput type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="Status">
            <Select value={status} onChange={(e) => setStatus(e.target.value as AttendanceStatus | "")}>
              {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
        </div>
      </Card>

      {evidenceMsg && <Banner tone="info">{evidenceMsg}</Banner>}

      {rows.loading ? (
        <Spinner />
      ) : rows.error ? (
        <Banner tone="error">{rows.error}</Banner>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-xs uppercase text-slate-500">
                <th className="px-2 py-2">Date</th>
                <th className="px-2 py-2">Employee</th>
                <th className="px-2 py-2">Planned</th>
                <th className="px-2 py-2">In</th>
                <th className="px-2 py-2">Out</th>
                <th className="px-2 py-2">Worked</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2">Flags</th>
                <th className="px-2 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {rows.data!.map((r) => (
                <tr key={r.shiftId} className="border-t border-slate-100">
                  <td className="px-2 py-2 text-slate-600">{r.date.slice(5)}</td>
                  <td className="px-2 py-2 font-medium text-slate-900">{r.displayName}</td>
                  <td className="px-2 py-2 text-slate-600">{r.scheduledStart ? `${r.scheduledStart}-${r.scheduledEnd}` : "-"}</td>
                  <td className="px-2 py-2 text-slate-600">
                    {r.punchIn ?? "-"}
                    {r.punchInEvidenceId && (
                      <button className="ml-1 text-xs text-blue-600 hover:underline" onClick={() => viewEvidence(r.punchInEvidenceId!)}>photo</button>
                    )}
                  </td>
                  <td className="px-2 py-2 text-slate-600">
                    {r.punchOut ?? "-"}
                    {r.punchOutEvidenceId && (
                      <button className="ml-1 text-xs text-blue-600 hover:underline" onClick={() => viewEvidence(r.punchOutEvidenceId!)}>photo</button>
                    )}
                  </td>
                  <td className="px-2 py-2 text-slate-600">{r.workedMinutes != null ? `${Math.floor(r.workedMinutes / 60)}h ${String(r.workedMinutes % 60).padStart(2, "0")}m` : "-"}</td>
                  <td className="px-2 py-2"><StatusBadge status={LABELS[r.status]} /></td>
                  <td className="px-2 py-2 text-xs text-slate-500">{r.flags.join(", ") || "-"}{r.hasAdjustment ? " (adjusted)" : ""}</td>
                  <td className="px-2 py-2 text-right">
                    {r.shiftId && r.plannedDayType === "working" && (
                      <button className="text-sm font-semibold text-slate-700 hover:underline" onClick={() => setCorrecting(r)}>Correct</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {correcting && (
        <CorrectionModal row={correcting} onClose={() => setCorrecting(null)} onSaved={() => { setCorrecting(null); rows.reload(); }} />
      )}
    </div>
  );
}

function CorrectionModal({
  row,
  onClose,
  onSaved,
}: {
  row: AttendanceRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { client, ctx } = useClient();
  const [inTime, setInTime] = useState(row.punchIn ?? "");
  const [outTime, setOutTime] = useState(row.punchOut ?? "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const changes: AdjustmentChange[] = [];
      // Entry.
      if (inTime && !row.punchInId) changes.push({ action: "add", direction: "in", time: inTime });
      else if (inTime && row.punchInId && inTime !== row.punchIn) changes.push({ action: "edit", direction: "in", punchId: row.punchInId, time: inTime });
      else if (!inTime && row.punchInId) changes.push({ action: "remove", direction: "in", punchId: row.punchInId });
      // Exit.
      if (outTime && !row.punchOutId) changes.push({ action: "add", direction: "out", time: outTime });
      else if (outTime && row.punchOutId && outTime !== row.punchOut) changes.push({ action: "edit", direction: "out", punchId: row.punchOutId, time: outTime });
      else if (!outTime && row.punchOutId) changes.push({ action: "remove", direction: "out", punchId: row.punchOutId });

      if (changes.length === 0) {
        setError("No changes to save.");
        setBusy(false);
        return;
      }
      await client.addAdjustment(ctx, row.shiftId!, { reason, changes });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
        <h2 className="mb-1 font-semibold text-slate-900">Correct {row.displayName} · {row.date.slice(5)}</h2>
        <p className="mb-4 text-sm text-slate-500">Manual entries are marked adjusted and audited. Original values are retained.</p>
        {error && <div className="mb-3"><Banner tone="error">{error}</Banner></div>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Entry (HH:mm)"><TextInput type="time" value={inTime} onChange={(e) => setInTime(e.target.value)} /></Field>
          <Field label="Exit (HH:mm)"><TextInput type="time" value={outTime} onChange={(e) => setOutTime(e.target.value)} /></Field>
        </div>
        <div className="mt-3">
          <Field label="Reason (required)"><TextInput value={reason} onChange={(e) => setReason(e.target.value)} required /></Field>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || !reason.trim()}>Save correction</Button>
        </div>
      </div>
    </div>
  );
}
