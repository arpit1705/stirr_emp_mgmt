// Pure month-close report builder (R9). One calculation drives both the
// on-screen ledger and the CSV export.

import type {
  LedgerDay,
  MonthlyEmployeeSummary,
  MonthlyReport,
} from "../data/dto";
import type { Employee, Punch, Shift } from "../data/types";
import { deriveDayStatus, aggregateTotals, type DayStatusResult } from "./status";
import { dateRange, formatLocalTime, localDate } from "./time";

function isActiveOn(emp: Employee, date: string): boolean {
  return emp.activePeriods.some((p) => {
    if (date < p.from) return false;
    if (p.to && date > p.to) return false;
    return true;
  });
}

/** Pick the effective entry and exit punches for a shift. */
export function effectivePunches(shiftPunches: Punch[]): {
  punchIn: Punch | null;
  punchOut: Punch | null;
} {
  const ins = shiftPunches
    .filter((p) => p.direction === "in")
    .sort((a, b) => a.serverTime.localeCompare(b.serverTime));
  const outs = shiftPunches
    .filter((p) => p.direction === "out")
    .sort((a, b) => a.serverTime.localeCompare(b.serverTime));
  // One effective event per direction per shift (latest valid revision wins;
  // adjusted punches are applied in place so "last" reflects corrections).
  return {
    punchIn: ins.length ? ins[ins.length - 1] : null,
    punchOut: outs.length ? outs[outs.length - 1] : null,
  };
}

export interface BuildReportParams {
  month: string; // YYYY-MM
  from: string;
  to: string;
  timeZone: string;
  nowIso: string;
  employees: Employee[];
  shifts: Shift[];
  punches: Punch[];
}

export function buildMonthlyReport(params: BuildReportParams): MonthlyReport {
  const { month, from, to, timeZone, nowIso, employees, shifts, punches } = params;
  const dates = dateRange(from, to);

  const summaries: MonthlyEmployeeSummary[] = employees.map((emp) => {
    const ledger: LedgerDay[] = [];
    const dayResults: DayStatusResult[] = [];

    for (const date of dates) {
      if (!isActiveOn(emp, date)) continue;
      const shift = shifts.find((s) => s.employeeId === emp.id && s.workDate === date) ?? null;
      const shiftPunches = shift ? punches.filter((p) => p.shiftId === shift.id) : [];
      const { punchIn, punchOut } = effectivePunches(shiftPunches);
      const onLeave = Boolean(shift?.leaveMarkedAt && shift?.leaveMarkedBy);

      const result = deriveDayStatus({
        plannedDayType: shift ? shift.plannedDayType : "unscheduled",
        expectedStart: shift?.expectedStart ?? null,
        expectedEnd: shift?.expectedEnd ?? null,
        punchInIso: punchIn?.serverTime ?? null,
        punchOutIso: punchOut?.serverTime ?? null,
        onLeave,
        nowIso,
      });
      dayResults.push(result);

      const adjusted = shiftPunches.some((p) => p.adjusted);
      const verification =
        punchOut?.verificationOutcome ?? punchIn?.verificationOutcome ?? null;

      ledger.push({
        date,
        dayType:
          result.status === "weekly-off"
            ? "weekly-off"
            : result.status === "on-leave"
              ? "on-leave"
              : result.status === "unscheduled"
                ? "unscheduled"
                : "working",
        plannedStart: shift?.expectedStart ? formatLocalTime(shift.expectedStart, timeZone) : null,
        plannedEnd: shift?.expectedEnd ? formatLocalTime(shift.expectedEnd, timeZone) : null,
        actualIn: punchIn ? formatLocalTime(punchIn.serverTime, timeZone) : null,
        actualOut: punchOut ? formatLocalTime(punchOut.serverTime, timeZone) : null,
        status: result.status,
        workedMinutes: result.workedMinutes,
        flags: result.flags,
        adjusted,
        verification,
      });
    }

    const totals = aggregateTotals(dayResults);
    return {
      employeeId: emp.id,
      displayName: emp.displayName,
      employeeCode: emp.employeeCode,
      plannedWorkingDays: totals.plannedWorkingDays,
      present: totals.present,
      absent: totals.absent,
      openRecords: totals.openRecords,
      weeklyOffs: totals.weeklyOffs,
      onLeave: totals.onLeave,
      lateArrivals: totals.lateArrivals,
      workedMinutes: totals.workedMinutes,
      ledger,
    };
  });

  return {
    month,
    timeZone,
    generatedAt: localDate(nowIso, timeZone) === month ? nowIso : nowIso,
    employees: summaries,
  };
}
