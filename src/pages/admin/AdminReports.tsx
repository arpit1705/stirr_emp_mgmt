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
      <h1 className="text-xl font-bold text-slate-900">Month close</h1>

      <Card>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Month"><TextInput type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></Field>
          <Field label="Employee">
            <Select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">All employees</option>
              {employees.data?.map((e) => <option key={e.id} value={e.id}>{e.displayName}</option>)}
            </Select>
          </Field>
          <div className="flex items-end gap-2">
            <Button variant="secondary" onClick={() => download("summary")}>Summary CSV</Button>
            <Button variant="secondary" onClick={() => download("daily")}>Daily CSV</Button>
          </div>
        </div>
      </Card>

      {error && <Banner tone="error">{error}</Banner>}

      {report.loading ? (
        <Spinner />
      ) : report.error ? (
        <Banner tone="error">{report.error}</Banner>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-xs uppercase text-slate-500">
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
                <RowWithLedger key={e.employeeId} summary={e} expanded={expanded === e.employeeId} onToggle={() => setExpanded(expanded === e.employeeId ? null : e.employeeId)} />
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );

  function RowWithLedger({ summary, expanded, onToggle }: { summary: MonthlyEmployeeSummary; expanded: boolean; onToggle: () => void }) {
    return (
      <>
        <tr className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={onToggle}>
          <td className="px-2 py-2 font-medium text-slate-900">{summary.displayName}</td>
          <td className="px-2 py-2">{summary.plannedWorkingDays}</td>
          <td className="px-2 py-2">{summary.present}</td>
          <td className="px-2 py-2">{summary.absent}</td>
          <td className="px-2 py-2">{summary.openRecords}</td>
          <td className="px-2 py-2">{summary.weeklyOffs}</td>
          <td className="px-2 py-2">{summary.onLeave}</td>
          <td className="px-2 py-2">{summary.lateArrivals}</td>
          <td className="px-2 py-2">{hm(summary.workedMinutes)}</td>
        </tr>
        {expanded && (
          <tr>
            <td colSpan={9} className="bg-slate-50 px-2 py-3">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left uppercase text-slate-500">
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
                      <tr key={d.date} className="border-t border-slate-200">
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
}
