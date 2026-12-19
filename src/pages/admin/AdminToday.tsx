import { useState } from "react";
import { useClient } from "@/app/AuthContext";
import { useAsync } from "@/app/useAsync";
import { Banner, Card, Spinner, StatusBadge } from "@/components/ui";
import type { AttendanceRow, AttendanceStatus } from "@/lib/data/dto";

type Filter = "all" | "working" | "present" | "weekly-off" | "review";

type Tone = "hero" | "brand" | "emerald" | "stone" | "rose";

const counts: { key: Filter; label: string; tone: Tone }[] = [
  { key: "working", label: "Scheduled", tone: "brand" },
  { key: "present", label: "Completed", tone: "emerald" },
  { key: "weekly-off", label: "Weekly offs", tone: "stone" },
  { key: "review", label: "Needs review", tone: "rose" },
];

const toneClasses: Record<Tone, { card: string; value: string; label: string; ring: string }> = {
  hero: {
    card: "border-transparent bg-linear-to-br from-stone-900 via-stone-900 to-brand-900",
    value: "text-white",
    label: "text-brand-200/90",
    ring: "ring-brand-400",
  },
  brand: {
    card: "border-brand-200/70 bg-linear-to-br from-white to-brand-50",
    value: "text-brand-700",
    label: "text-stone-500",
    ring: "ring-brand-500",
  },
  emerald: {
    card: "border-emerald-200/70 bg-linear-to-br from-white to-emerald-50",
    value: "text-emerald-700",
    label: "text-stone-500",
    ring: "ring-emerald-500",
  },
  stone: {
    card: "border-stone-200 bg-linear-to-br from-white to-stone-100",
    value: "text-stone-700",
    label: "text-stone-500",
    ring: "ring-stone-500",
  },
  rose: {
    card: "border-rose-200/70 bg-linear-to-br from-white to-rose-50",
    value: "text-rose-700",
    label: "text-stone-500",
    ring: "ring-rose-500",
  },
};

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
        <h1 className="text-2xl font-bold tracking-tight text-stone-900">Today</h1>
        <p className="text-sm font-medium text-stone-500">{data.localDate}</p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-3">
        <CountCard
          className="col-span-2 sm:col-span-1"
          label="Currently working"
          tone="hero"
          value={data.currentlyWorking}
          active={false}
          onClick={() => setFilter("working")}
        />
        {counts.map((c) => (
          <CountCard
            key={c.key}
            label={c.label}
            tone={c.tone}
            value={stat[c.key]}
            active={filter === c.key}
            onClick={() => setFilter(filter === c.key ? "all" : c.key)}
          />
        ))}
      </div>

      {filter !== "all" && (
        <div className="flex items-center justify-between gap-2 text-sm text-stone-600">
          <span className="font-medium">
            Showing {rows.length} of {data.rows.length}
          </span>
          <button className="font-semibold text-brand-700 hover:text-brand-800 hover:underline" onClick={() => setFilter("all")}>
            Show all
          </button>
        </div>
      )}

      {rows.length === 0 ? (
        <Card>
          <p className="p-6 text-center text-sm text-stone-500">No matching rows.</p>
        </Card>
      ) : (
        <>
          {/* Phones: one card per shift. */}
          <ul className="space-y-2 sm:hidden">
            {rows.map((r) => (
              <li key={r.shiftId} className="rounded-2xl border border-stone-200/80 bg-white p-3.5 shadow-card transition">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-stone-900">{r.displayName}</p>
                    <p className="text-xs text-stone-500">{r.employeeCode}</p>
                  </div>
                  <StatusBadge status={labelFor(r.status)} />
                </div>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">Planned</dt>
                    <dd className="font-medium tabular-nums text-stone-700">{r.scheduledStart ? `${r.scheduledStart}-${r.scheduledEnd}` : "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">In</dt>
                    <dd className="font-medium tabular-nums text-stone-700">{r.punchIn ?? "-"}</dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">Out</dt>
                    <dd className="font-medium tabular-nums text-stone-700">{r.punchOut ?? "-"}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>

          {/* Larger screens: table. */}
          <Card className="hidden sm:block">
            <div className="overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-stone-200 text-left text-[11px] font-semibold uppercase tracking-wider text-stone-400">
                    <th className="px-2 py-2">Employee</th>
                    <th className="px-2 py-2">Planned</th>
                    <th className="px-2 py-2">In</th>
                    <th className="px-2 py-2">Out</th>
                    <th className="px-2 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.shiftId} className="border-t border-stone-100 transition-colors hover:bg-brand-50/40">
                      <td className="px-2 py-2">
                        <div className="font-medium text-stone-900">{r.displayName}</div>
                        <div className="text-xs text-stone-500">{r.employeeCode}</div>
                      </td>
                      <td className="px-2 py-2 text-stone-600">
                        {r.scheduledStart ? `${r.scheduledStart}-${r.scheduledEnd}` : "-"}
                      </td>
                      <td className="px-2 py-2 text-stone-600">{r.punchIn ?? "-"}</td>
                      <td className="px-2 py-2 text-stone-600">{r.punchOut ?? "-"}</td>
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
  tone,
  value,
  active,
  onClick,
}: {
  className?: string;
  label: string;
  tone: Tone;
  value: number;
  active: boolean;
  onClick: () => void;
}) {
  const t = toneClasses[tone];
  return (
    <button
      onClick={onClick}
      className={`rounded-2xl border p-3.5 text-left shadow-card transition hover:-translate-y-0.5 hover:shadow-lift ${t.card} ${className} ${
        active ? `ring-2 ring-offset-2 ring-offset-stone-50 ${t.ring}` : ""
      }`}
    >
      <div className={`text-3xl font-bold tracking-tight tabular-nums ${t.value}`}>{value}</div>
      <div className={`mt-0.5 text-xs font-semibold uppercase tracking-wide ${t.label}`}>{label}</div>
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
