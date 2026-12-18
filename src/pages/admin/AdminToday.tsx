import { useState } from "react";
import { useClient } from "@/app/AuthContext";
import { useAsync } from "@/app/useAsync";
import { Banner, Card, Spinner, StatusBadge } from "@/components/ui";
import type { AttendanceRow, AttendanceStatus } from "@/lib/data/dto";

type Filter = "all" | "working" | "present" | "weekly-off" | "review";

const counts: { key: Filter; label: string }[] = [
  { key: "working", label: "Scheduled" },
  { key: "present", label: "Completed" },
  { key: "weekly-off", label: "Weekly offs" },
  { key: "review", label: "Needs review" },
];

function matches(row: AttendanceRow, filter: Filter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "working":
      return row.plannedDayType === "working";
    case "present":
      return row.status === "present";
    case "weekly-off":
      return row.status === "weekly-off";
    case "review":
      return row.status === "missing-exit" || row.status === "absent";
  }
}

export default function AdminToday() {
  const { client, ctx } = useClient();
  const { data, loading, error } = useAsync(() => client.getTodayDashboard(ctx), []);
  const [filter, setFilter] = useState<Filter>("all");

  if (loading) return <Spinner />;
  if (error) return <Banner tone="error">{error}</Banner>;
  if (!data) return null;

  const stat: Record<Filter, number> = {
    all: data.rows.length,
    working: data.scheduledHeadcount,
    present: data.completedShifts,
    "weekly-off": data.weeklyOffs,
    review: data.needsReview,
  };

  const rows = data.rows.filter((r) => matches(r, filter));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Today</h1>
        <p className="text-sm text-slate-500">{data.localDate}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <CountCard label="Currently working" value={data.currentlyWorking} active={false} onClick={() => setFilter("working")} />
        {counts.map((c) => (
          <CountCard
            key={c.key}
            label={c.label}
            value={stat[c.key]}
            active={filter === c.key}
            onClick={() => setFilter(filter === c.key ? "all" : c.key)}
          />
        ))}
      </div>

      <Card>
        {rows.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">No matching rows.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-slate-500">
                  <th className="px-2 py-2">Employee</th>
                  <th className="px-2 py-2">Planned</th>
                  <th className="px-2 py-2">In</th>
                  <th className="px-2 py-2">Out</th>
                  <th className="px-2 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.shiftId} className="border-t border-slate-100">
                    <td className="px-2 py-2">
                      <div className="font-medium text-slate-900">{r.displayName}</div>
                      <div className="text-xs text-slate-500">{r.employeeCode}</div>
                    </td>
                    <td className="px-2 py-2 text-slate-600">
                      {r.scheduledStart ? `${r.scheduledStart}-${r.scheduledEnd}` : "-"}
                    </td>
                    <td className="px-2 py-2 text-slate-600">{r.punchIn ?? "-"}</td>
                    <td className="px-2 py-2 text-slate-600">{r.punchOut ?? "-"}</td>
                    <td className="px-2 py-2">
                      <StatusBadge status={labelFor(r.status)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function CountCard({
  label,
  value,
  active,
  onClick,
}: {
  label: string;
  value: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-xl border p-3 text-left transition ${
        active ? "border-slate-900 bg-white ring-2 ring-slate-900" : "border-slate-200 bg-white hover:border-slate-300"
      }`}
    >
      <div className="text-2xl font-bold text-slate-900">{value}</div>
      <div className="text-xs text-slate-500">{label}</div>
    </button>
  );
}

const LABELS: Record<AttendanceStatus, string> = {
  upcoming: "Upcoming",
  "awaiting-entry": "Awaiting entry",
  absent: "Absent",
  working: "Working",
  "missing-exit": "Missing exit",
  present: "Present",
  "weekly-off": "Weekly off",
  "on-leave": "On leave",
  unscheduled: "Unscheduled",
};
function labelFor(s: AttendanceStatus): string {
  return LABELS[s];
}
