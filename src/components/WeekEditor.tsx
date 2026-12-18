import type { WeekdayPlan, Weekday } from "@/lib/data/types";
import { DEFAULT_END_TIME, DEFAULT_START_TIME, WEEKDAY_LABELS } from "@/lib/domain/schedule";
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
          <div
            key={d.weekday}
            className="flex flex-col gap-2 rounded-lg border border-slate-200 p-2 sm:flex-row sm:flex-wrap sm:items-center"
          >
            <div className="flex items-center justify-between gap-2 sm:contents">
              <span className="text-sm font-medium text-slate-700 sm:w-24">{WEEKDAY_LABELS[d.weekday]}</span>
              <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-600 sm:min-h-0 sm:text-xs">
                <input
                  type="checkbox"
                  checked={d.weeklyOff}
                  onChange={(e) =>
                    update(d.weekday, {
                      weeklyOff: e.target.checked,
                      // Re-enabling a day with no times prefills the default shift.
                      ...(!e.target.checked && {
                        startTime: d.startTime || DEFAULT_START_TIME,
                        endTime: d.endTime || DEFAULT_END_TIME,
                      }),
                    })
                  }
                  className="h-5 w-5 sm:h-4 sm:w-4"
                />
                Weekly off
              </label>
            </div>
            {!d.weeklyOff && (
              <div className="flex items-center gap-2">
                <TextInput
                  type="time"
                  value={d.startTime ?? ""}
                  onChange={(e) => update(d.weekday, { startTime: e.target.value })}
                  className="flex-1 sm:w-28 sm:flex-none"
                  aria-label={`${WEEKDAY_LABELS[d.weekday]} start`}
                />
                <span className="text-slate-400">to</span>
                <TextInput
                  type="time"
                  value={d.endTime ?? ""}
                  onChange={(e) => update(d.weekday, { endTime: e.target.value })}
                  className="flex-1 sm:w-28 sm:flex-none"
                  aria-label={`${WEEKDAY_LABELS[d.weekday]} end`}
                />
                {overnight && <span className="shrink-0 text-xs font-medium text-amber-600">+1 day</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
