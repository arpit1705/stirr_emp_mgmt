import { useState } from "react";
import { useClient } from "@/app/AuthContext";
import { useAsync, errorMessage } from "@/app/useAsync";
import { Actions, Banner, Button, Card, Field, Modal, Select, Spinner, TextInput } from "@/components/ui";
import { addDays, todayLocalDate } from "@/lib/domain/time";
import type { RosterCell, PublishRosterResult } from "@/lib/data/dto";

function startOfWeek(date: string): string {
  const day = new Date(date + "T00:00:00").getDay(); // 0 Sun
  return addDays(date, -day);
}

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function dayLabel(date: string): string {
  return SHORT_DAYS[new Date(date + "T00:00:00").getDay()];
}

export default function AdminRoster() {
  const { client, ctx } = useClient();
  const [weekStart, setWeekStart] = useState(() => startOfWeek(todayLocalDate("UTC")));
  const weekEnd = addDays(weekStart, 6);
  const roster = useAsync(() => client.getRoster(ctx, weekStart, weekEnd), [weekStart]);
  const [publishMsg, setPublishMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [override, setOverride] = useState<{ employeeId: string; date: string; name: string } | null>(null);
  // Phones show one day at a time; weeks start on Sunday so this is also the weekday.
  const [dayIndex, setDayIndex] = useState(() => new Date(todayLocalDate("UTC") + "T00:00:00").getDay());

  async function publish() {
    setError(null);
    setPublishMsg(null);
    try {
      const res: PublishRosterResult = await client.publishRoster(ctx, { from: weekStart, to: weekEnd });
      setPublishMsg(
        `Published ${res.affected} shifts (${res.created} new, ${res.updated} updated, ${res.skippedFrozen} frozen).`
      );
      roster.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const selectedDate = roster.data?.dates[dayIndex] ?? roster.data?.dates[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold text-slate-900">Roster</h1>
          <Button className="sm:hidden" onClick={publish}>Publish week</Button>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" aria-label="Previous week" onClick={() => setWeekStart(addDays(weekStart, -7))}>
            ‹<span className="hidden sm:inline">Prev</span>
          </Button>
          <span className="flex-1 text-center text-sm text-slate-600 sm:flex-none">
            {weekStart} – {weekEnd}
          </span>
          <Button variant="secondary" aria-label="Next week" onClick={() => setWeekStart(addDays(weekStart, 7))}>
            <span className="hidden sm:inline">Next</span>›
          </Button>
          <Button className="hidden sm:inline-flex" onClick={publish}>Publish week</Button>
        </div>
      </div>

      {publishMsg && <Banner tone="success">{publishMsg}</Banner>}
      {error && <Banner tone="error">{error}</Banner>}

      {roster.loading ? (
        <Spinner />
      ) : roster.error ? (
        <Banner tone="error">{roster.error}</Banner>
      ) : (
        <>
          {/* Phones: pick a day, then see everyone's shift for it. */}
          <div className="space-y-3 sm:hidden">
            <div className="no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3">
              {roster.data!.dates.map((d, i) => (
                <button
                  key={d}
                  onClick={() => setDayIndex(i)}
                  className={`flex min-w-[3.25rem] flex-1 flex-col items-center rounded-lg border px-2 py-1.5 text-xs font-medium ${
                    d === selectedDate
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-600"
                  }`}
                >
                  <span>{dayLabel(d)}</span>
                  <span className="text-base font-semibold">{d.slice(8)}</span>
                </button>
              ))}
            </div>
            <ul className="space-y-2">
              {roster.data!.rows.map((row) => {
                const cell = row.cells.find((c) => c.date === selectedDate);
                if (!cell) return null;
                return (
                  <li key={row.employeeId}>
                    <button
                      disabled={cell.started}
                      onClick={() => setOverride({ employeeId: row.employeeId, date: cell.date, name: row.displayName })}
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm active:bg-slate-50 disabled:opacity-60"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900">{row.displayName}</p>
                        <p className="text-xs text-slate-500">
                          {row.employeeCode}
                          {cell.started ? " · started (frozen)" : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right text-sm">
                        <CellContent cell={cell} />
                      </div>
                    </button>
                  </li>
                );
              })}
              {roster.data!.rows.length === 0 && <p className="text-sm text-slate-500">No employees yet.</p>}
            </ul>
          </div>

          {/* Larger screens: week grid with a pinned employee column. */}
          <Card className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-slate-500">
                  <th className="sticky left-0 z-[1] bg-white px-2 py-2">Employee</th>
                  {roster.data!.dates.map((d) => (
                    <th key={d} className="px-2 py-2">
                      {dayLabel(d)} {d.slice(5)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {roster.data!.rows.map((row) => (
                  <tr key={row.employeeId} className="border-t border-slate-100">
                    <td className="sticky left-0 z-[1] bg-white px-2 py-2">
                      <div className="font-medium text-slate-900">{row.displayName}</div>
                      <div className="text-xs text-slate-500">{row.employeeCode}</div>
                    </td>
                    {row.cells.map((cell) => (
                      <td key={cell.date} className="px-1 py-1">
                        <button
                          disabled={cell.started}
                          onClick={() => setOverride({ employeeId: row.employeeId, date: cell.date, name: row.displayName })}
                          className="w-full rounded-md border border-slate-200 p-1 text-left text-xs hover:border-slate-400 disabled:opacity-50"
                          title={cell.started ? "Shift started (frozen)" : "Click to override"}
                        >
                          <CellContent cell={cell} />
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {override && (
        <OverrideModal
          employeeId={override.employeeId}
          date={override.date}
          name={override.name}
          onClose={() => setOverride(null)}
          onSaved={() => { setOverride(null); roster.reload(); }}
        />
      )}
    </div>
  );
}

function CellContent({ cell }: { cell: RosterCell }) {
  if (cell.plannedDayType === "weeklyOff")
    return <span className="text-slate-400">Off</span>;
  if (cell.plannedDayType === "unscheduled")
    return <span className="text-slate-300">—</span>;
  return (
    <span className="text-slate-700">
      {cell.startTime}-{cell.endTime}
      {cell.overnight && <span className="text-amber-600"> +1</span>}
      <br />
      <span className={cell.published ? "text-green-600" : "text-amber-600"}>
        {cell.published ? "published" : "draft"}
        {cell.isOverride ? " · override" : ""}
      </span>
    </span>
  );
}

function OverrideModal({
  employeeId,
  date,
  name,
  onClose,
  onSaved,
}: {
  employeeId: string;
  date: string;
  name: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { client, ctx } = useClient();
  const [dayType, setDayType] = useState<"working" | "weeklyOff">("working");
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("17:00");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await client.saveRosterException(ctx, employeeId, date, {
        plannedDayType: dayType,
        startTime: dayType === "working" ? startTime : undefined,
        endTime: dayType === "working" ? endTime : undefined,
        reason: reason || "Manual override",
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal label={`Override ${date}`}>
      <h2 className="mb-1 font-semibold text-slate-900">Override {date.slice(5)}</h2>
      <p className="mb-4 text-sm text-slate-500">{name}. This override wins over the recurring rule. Publish to expose it.</p>
      {error && <div className="mb-3"><Banner tone="error">{error}</Banner></div>}
      <div className="space-y-3">
        <Field label="Day type">
          <Select value={dayType} onChange={(e) => setDayType(e.target.value as "working" | "weeklyOff")}>
            <option value="working">Working</option>
            <option value="weeklyOff">Weekly off</option>
          </Select>
        </Field>
        {dayType === "working" && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Start"><TextInput type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} /></Field>
            <Field label="End"><TextInput type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></Field>
          </div>
        )}
        <Field label="Reason">
          <TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. covering a colleague" />
        </Field>
      </div>
      <Actions className="mt-5">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={save} disabled={busy}>Save override</Button>
      </Actions>
    </Modal>
  );
}
