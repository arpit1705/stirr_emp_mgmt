import type { WeekdayPlan, Weekday } from "@/lib/data/types";
import { WEEKDAY_LABELS } from "@/lib/domain/schedule";
import { TextInput } from "./ui";

export function WeekEditor({
  week,
  onChange,
}: {
  week: WeekdayPlan[];
  onChange: (week: WeekdayPlan[]) => void;
}) {
  function update(weekday: Weekday, patch: Partial<WeekdayPlan>) {
    onChange(week.map((d) => (d.weekday === weekday ? { ...d, ...patch } : d)));
  }

  return (
    <div className="space-y-2">
      {week.map((d) => {
        const overnight = !d.weeklyOff && d.startTime && d.endTime && d.endTime <= d.startTime;
        return (
          <div key={d.weekday} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 p-2">
            <span className="w-24 text-sm font-medium text-slate-700">{WEEKDAY_LABELS[d.weekday]}</span>
            <label className="flex items-center gap-1 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={d.weeklyOff}
                onChange={(e) => update(d.weekday, { weeklyOff: e.target.checked })}
                className="h-4 w-4"
              />
              Weekly off
            </label>
            {!d.weeklyOff && (
              <div className="flex items-center gap-2">
                <TextInput
                  type="time"
                  value={d.startTime ?? ""}
                  onChange={(e) => update(d.weekday, { startTime: e.target.value })}
                  className="w-28"
                  aria-label={`${WEEKDAY_LABELS[d.weekday]} start`}
                />
                <span className="text-slate-400">to</span>
                <TextInput
                  type="time"
                  value={d.endTime ?? ""}
                  onChange={(e) => update(d.weekday, { endTime: e.target.value })}
                  className="w-28"
                  aria-label={`${WEEKDAY_LABELS[d.weekday]} end`}
                />
                {overnight && <span className="text-xs font-medium text-amber-600">+1 day</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
