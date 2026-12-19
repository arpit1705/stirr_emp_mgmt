import { useState } from "react";
import { useClient } from "@/app/AuthContext";
import { useAsync, errorMessage } from "@/app/useAsync";
import { Banner, Button, Card, Field, Select, Spinner, StatusBadge, TextInput } from "@/components/ui";
import type { AttendanceStatus, MonthlyEmployeeSummary } from "@/lib/data/dto";

const LABELS: Record<AttendanceStatus, string> = {
  upcoming: "Upcoming", "awaiting-entry": "Awaiting entry", absent: "Absent", working: "Working",
  "missing-exit": "Missing exit", present: "Present", "weekly-off": "Weekly off", "on-leave": "On leave", unscheduled: "Unscheduled",
};

function thisMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function hm(min: number): string {
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
}

export default function AdminReports() {
  const { client, ctx } = useClient();
  const [month, setMonth] = useState(thisMonth());
  const [employeeId, setEmployeeId] = useState<string>("");
  const employees = useAsync(() => client.listEmployees(ctx), []);
  const report = useAsync(() => client.getMonthlyReport(ctx, month, employeeId || undefined), [month, employeeId]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function download(kind: "summary" | "daily") {
    setError(null);
    try {
      const csv = await client.exportMonthlyCsv(ctx, month, kind, employeeId || undefined);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `attendance-${kind}-${month}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight text-stone-900">Month close</h1>

      <Card>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Field label="Month"><TextInput type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>
          <Field label="Employee">
            <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">All employees</option>
              {employees.data?.map((e) => <option key={e.id} value={e.id}>{e.displayName}</option>)}
            </Select>
          </Field>
          <div className="col-span-2 flex items-end gap-2">
            <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => download("summary")}>Summary CSV</Button>
            <Button variant="secondary" className="flex-1 sm:flex-none" onClick={() => download("daily")}>Daily CSV</Button>
          </div>
        </div>
      </Card>

      {error && <Banner tone="error">{error}</Banner>}

      {report.loading ? (
        <Spinner />
      ) : report.error ? (
        <Banner tone="error">{report.error}</Banner>
      ) : report.data!.employees.length === 0 ? (
        <Card>
          <p className="p-6 text-center text-sm text-stone-500">No attendance for this month.</p>
        </Card>
      ) : (
        <>
          {/* Phones: one card per employee with an expandable daily ledger. */}
          <ul className="space-y-2 sm:hidden">
            {report.data!.employees.map((e) => (
              <SummaryCard
                key={e.employeeId}
                summary={e}
                expanded={expanded === e.employeeId}
                onToggle={() => setExpanded(expanded === e.employeeId ? null : e.employeeId)}
              />
            ))}
          </ul>

          {/* Larger screens: table. */}
          <Card className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[720px] text-sm tabular-nums">
              <thead>
                <tr className="border-b border-stone-200 text-left text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                  <th className="px-2 py-2">Employee</th>
                  <th className="px-2 py-2">Planned</th>
                  <th className="px-2 py-2">Present</th>
                  <th className="px-2 py-2">Absent</th>
                  <th className="px-2 py-2">Open</th>
                  <th className="px-2 py-2">Offs</th>
                  <th className="px-2 py-2">Leave</th>
                  <th className="px-2 py-2">Late</th>
                  <th className="px-2 py-2">Worked</th>
                </tr>
              </thead>
              <tbody>
                {report.data!.employees.map((e) => (
                  <RowWithLedger
                    key={e.employeeId}
                    summary={e}
                    expanded={expanded === e.employeeId}
                    onToggle={() => setExpanded(expanded === e.employeeId ? null : e.employeeId)}
                  />
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}

type RowProps = { summary: MonthlyEmployeeSummary; expanded: boolean; onToggle: () => void };

function SummaryCard({ summary, expanded, onToggle }: RowProps) {
  const stats: [string, number][] = [
    ["Planned", summary.plannedWorkingDays],
    ["Present", summary.present],
    ["Absent", summary.absent],
    ["Open", summary.openRecords],
    ["Offs", summary.weeklyOffs],
    ["Leave", summary.onLeave],
    ["Late", summary.lateArrivals],
  ];
  return (
    <li className="rounded-2xl border border-stone-200/80 bg-white shadow-card">
      <div className="p-3">
        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 truncate font-semibold text-stone-900">{summary.displayName}</p>
          <p className="shrink-0 text-sm font-bold tabular-nums text-brand-700">{hm(summary.workedMinutes)}</p>
        </div>
        <dl className="mt-2 grid grid-cols-4 gap-x-2 gap-y-1.5 text-center">
          {stats.map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse rounded-lg bg-stone-50 py-1.5 ring-1 ring-inset ring-stone-200/60">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-stone-400">{label}</dt>
              <dd className="text-base font-bold tabular-nums text-stone-900">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <button
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between rounded-b-2xl border-t border-stone-100 px-3 text-sm font-semibold text-brand-700 transition-colors hover:bg-brand-50/50"
      >
        {expanded ? "Hide daily ledger" : "Show daily ledger"}
        <span aria-hidden>{expanded ? "▴" : "▾"}</span>
      </button>
      {expanded && (
        <ul className="divide-y divide-stone-100 border-t border-stone-100 text-sm">
          {summary.ledger.map((d) => (
            <li key={d.date} className="px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-stone-800">{d.date.slice(5)}</span>
                <StatusBadge status={LABELS[d.status]} />
              </div>
              <p className="mt-0.5 text-xs text-stone-500">
                Planned {d.plannedStart ? `${d.plannedStart}-${d.plannedEnd}` : "-"} · {d.actualIn ?? "-"} → {d.actualOut ?? "-"}
                {d.workedMinutes ? ` · ${hm(d.workedMinutes)}` : ""}
              </p>
              {(d.flags.length > 0 || d.adjusted || d.verification) && (
                <p className="text-xs text-amber-700">
                  {[d.flags.join(", "), d.adjusted ? "adjusted" : "", d.verification ?? ""].filter(Boolean).join(" · ")}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function RowWithLedger({ summary, expanded, onToggle }: RowProps) {
  return (
    <>
      <tr className={`cursor-pointer border-t border-stone-100 transition-colors hover:bg-brand-50/40 ${expanded ? "bg-brand-50/60" : ""}`} onClick={onToggle}>
        <td className="px-2 py-2 font-semibold text-stone-900">{summary.displayName}</td>
        <td className="px-2 py-2">{summary.plannedWorkingDays}</td>
        <td className="px-2 py-2">{summary.present}</td>
        <td className="px-2 py-2">{summary.absent}</td>
        <td className="px-2 py-2">{summary.openRecords}</td>
        <td className="px-2 py-2">{summary.weeklyOffs}</td>
        <td className="px-2 py-2">{summary.onLeave}</td>
        <td className="px-2 py-2">{summary.lateArrivals}</td>
        <td className="px-2 py-2 font-semibold text-brand-700">{hm(summary.workedMinutes)}</td>
      </tr>
      {expanded && (
        <tr>
          <td colSpan={9} className="bg-stone-50/80 px-2 py-3 shadow-[inset_0_2px_4px_rgb(41_37_36/0.04)]">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                    <th className="px-2 py-1">Date</th>
                    <th className="px-2 py-1">Planned</th>
                    <th className="px-2 py-1">In</th>
                    <th className="px-2 py-1">Out</th>
                    <th className="px-2 py-1">Status</th>
                    <th className="px-2 py-1">Worked</th>
                    <th className="px-2 py-1">Flags</th>
                    <th className="px-2 py-1">Verify</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.ledger.map((d) => (
                    <tr key={d.date} className="border-t border-stone-200">
                      <td className="px-2 py-1">{d.date.slice(5)}</td>
                      <td className="px-2 py-1">{d.plannedStart ? `${d.plannedStart}-${d.plannedEnd}` : "-"}</td>
                      <td className="px-2 py-1">{d.actualIn ?? "-"}</td>
                      <td className="px-2 py-1">{d.actualOut ?? "-"}</td>
                      <td className="px-2 py-1"><StatusBadge status={LABELS[d.status]} /></td>
                      <td className="px-2 py-1">{d.workedMinutes ? hm(d.workedMinutes) : "-"}</td>
                      <td className="px-2 py-1">{d.flags.join(", ") || "-"}{d.adjusted ? " (adj)" : ""}</td>
                      <td className="px-2 py-1">{d.verification ?? "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
