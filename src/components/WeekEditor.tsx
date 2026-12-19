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
            className={`flex flex-col gap-2 rounded-xl border p-2.5 transition-colors sm:flex-row sm:flex-wrap sm:items-center ${d.weeklyOff ? "border-dashed border-stone-200 bg-stone-50/70" : "border-stone-200 bg-white"}`}
          >
            <div className="flex items-center justify-between gap-2 sm:contents">
              <span className="text-sm font-semibold text-stone-800 sm:w-24">{WEEKDAY_LABELS[d.weekday]}</span>
              <label className="flex min-h-[44px] items-center gap-2 text-sm text-stone-600 sm:min-h-0 sm:text-xs">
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
                <span className="text-stone-400">to</span>
                <TextInput
                  type="time"
                  value={d.endTime ?? ""}
                  onChange={(e) => update(d.weekday, { endTime: e.target.value })}
                  className="flex-1 sm:w-28 sm:flex-none"
                  aria-label={`${WEEKDAY_LABELS[d.weekday]} end`}
                />
                {overnight && <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-600/20">+1 day</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
