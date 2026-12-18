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

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-3">
        <CountCard
          className="col-span-2 sm:col-span-1"
          label="Currently working"
          value={data.currentlyWorking}
          active={false}
          onClick={() => setFilter("working")}
        />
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

      {filter !== "all" && (
        <div className="flex items-center justify-between gap-2 text-sm text-slate-600">
          <span>
            Showing {rows.length} of {data.rows.length}
          </span>
          <button className="font-semibold text-slate-700 hover:underline" onClick={() => setFilter("all")}>
            Show all
          </button>
        </div>
      )}

      {rows.length === 0 ? (
        <Card>
          <p className="p-4 text-sm text-slate-500">No matching rows.</p>
        </Card>
      ) : (
        <>
          {/* Phones: one card per shift. */}
          <ul className="space-y-2 sm:hidden">
            {rows.map((r) => (
              <li key={r.shiftId} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-900">{r.displayName}</p>
                    <p className="text-xs text-slate-500">{r.employeeCode}</p>
                  </div>
                  <StatusBadge status={labelFor(r.status)} />
                </div>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <dt className="text-xs text-slate-400">Planned</dt>
                    <dd className="text-slate-700">{r.scheduledStart ? `${r.scheduledStart}-${r.scheduledEnd}` : "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">In</dt>
                    <dd className="text-slate-700">{r.punchIn ?? "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-400">Out</dt>
                    <dd className="text-slate-700">{r.punchOut ?? "-"}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>

          {/* Larger screens: table. */}
          <Card className="hidden sm:block">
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
          </Card>
        </>
      )}
    </div>
  );
}

function CountCard({
  className = "",
  label,
  value,
  active,
  onClick,
}: {
  className?: string;
  label: string;
  value: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-xl border p-3 text-left transition ${className} ${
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
