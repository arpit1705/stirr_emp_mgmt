// Pure builders that turn raw rows (fetched from Supabase under RLS) into the
// view DTOs the UI consumes. No I/O and no authority: anything that must be
// enforced (punch windows, leave rules, frozen shifts) is re-checked by the
// database functions in supabase/migrations.

import type {
  AttendanceRow,
  PunchReceipt,
  RosterCell,
  RosterDayView,
  RosterResult,
  RosterRow,
  TodayDashboard,
  TodayShiftView,
  HistoryDayView,
} from "./dto";
import type { Cafe, Employee, PlannedDayType, Punch, ScheduleVersion, Shift, Weekday } from "./types";
import {
  addDays,
  dateRange,
  elapsedMinutes,
  formatLocalTime,
  toLocalIso,
  weekdayOf,
} from "../domain/time";
import { planForWeekday } from "../domain/schedule";
import { checkPunchInWindow } from "../domain/punchRules";
import { deriveDayStatus, STATUS_LABELS, type DayStatusResult } from "../domain/status";
import { leaveEligibility } from "../domain/leaveRules";
import { effectivePunches } from "../domain/report";

// ---- schedule lookups ----

/** Latest schedule version for an employee, optionally the one covering a date. */
export function latestSchedule(
  versions: ScheduleVersion[],
  employeeId: string,
  onDate?: string
): ScheduleVersion | null {
  const matches = versions
    .filter((v) => v.employeeId === employeeId)
    .filter((v) => (onDate ? v.effectiveFrom <= onDate && (!v.effectiveTo || v.effectiveTo >= onDate) : true))
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.version - a.version);
  return matches[0] ?? null;
}

export interface PlannedCell {
  plannedDayType: PlannedDayType;
  startTime?: string;
  endTime?: string;
  overnight?: boolean;
}

/** What the recurring weekly schedule says about a date (ignores published shifts). */
export function plannedCellFor(versions: ScheduleVersion[], employeeId: string, date: string): PlannedCell {
  const sched = latestSchedule(versions, employeeId, date);
  if (!sched) return { plannedDayType: "unscheduled" };
  const plan = planForWeekday(sched.weekdays, weekdayOf(date) as Weekday);
  if (!plan) return { plannedDayType: "unscheduled" };
  if (plan.weeklyOff) return { plannedDayType: "weeklyOff" };
  return {
    plannedDayType: "working",
    startTime: plan.startTime,
    endTime: plan.endTime,
    overnight: plan.overnight,
  };
}

export function nextWorkingDate(versions: ScheduleVersion[], employeeId: string, fromDate: string): string | null {
  for (let i = 1; i <= 14; i++) {
    const d = addDays(fromDate, i);
    if (plannedCellFor(versions, employeeId, d).plannedDayType === "working") return d;
  }
  return null;
}

export function activeEmployeesInRange(employees: Employee[], from: string, to: string): Employee[] {
  return employees.filter((e) => e.activePeriods.some((p) => p.from <= to && (!p.to || p.to >= from)));
}

// ---- punches + status ----

export function shiftPunchesSorted(punches: Punch[], shiftId: string): Punch[] {
  return punches
    .filter((p) => p.shiftId === shiftId)
    .sort((a, b) => a.serverTime.localeCompare(b.serverTime));
}

export function isOnLeave(shift: Shift): boolean {
  return Boolean(shift.leaveMarkedAt && shift.leaveMarkedBy);
}

function statusFor(shift: Shift, shiftPunches: Punch[], nowI: string): DayStatusResult {
  const { punchIn, punchOut } = effectivePunches(shiftPunches);
  return deriveDayStatus({
    plannedDayType: shift.plannedDayType,
    expectedStart: shift.expectedStart,
    expectedEnd: shift.expectedEnd,
    punchInIso: punchIn?.serverTime ?? null,
    punchOutIso: punchOut?.serverTime ?? null,
    onLeave: isOnLeave(shift),
    nowIso: nowI,
  });
}

/** A published overnight shift from a prior day that still has an open entry. */
export function openOvernightShift(shifts: Shift[], punches: Punch[], employeeId: string, nowI: string): Shift | null {
  const candidates = shifts.filter((s) => s.employeeId === employeeId && s.published && s.overnight);
  for (const s of candidates) {
    const { punchIn, punchOut } = effectivePunches(shiftPunchesSorted(punches, s.id));
    if (punchIn && !punchOut && s.expectedEnd && nowI <= addHoursIso(s.expectedEnd, 12)) return s;
  }
  return null;
}

// ---- admin roster ----

export function buildRoster(params: {
  from: string;
  to: string;
  timeZone: string;
  nowIso: string;
  employees: Employee[];
  scheduleVersions: ScheduleVersion[];
  shifts: Shift[];
}): RosterResult {
  const { from, to, timeZone: tz, nowIso: nowI, employees, scheduleVersions, shifts } = params;
  const dates = dateRange(from, to);
  const rows: RosterRow[] = activeEmployeesInRange(employees, from, to).map((emp) => {
    const cells: RosterCell[] = dates.map((date) => {
      const shift = shifts.find((s) => s.employeeId === emp.id && s.workDate === date);
      if (shift) {
        return {
          date,
          weekday: weekdayOf(date),
          plannedDayType: shift.plannedDayType,
          startTime: shift.expectedStart ? formatLocalTime(shift.expectedStart, tz) : undefined,
          endTime: shift.expectedEnd ? formatLocalTime(shift.expectedEnd, tz) : undefined,
          overnight: shift.overnight,
          isOverride: shift.overrideReason != null,
          published: shift.published,
          shiftId: shift.id,
          started: shift.expectedStart ? shift.expectedStart <= nowI : false,
        };
      }
      const planned = plannedCellFor(scheduleVersions, emp.id, date);
      return {
        date,
        weekday: weekdayOf(date),
        plannedDayType: planned.plannedDayType,
        startTime: planned.startTime,
        endTime: planned.endTime,
        overnight: planned.overnight,
        isOverride: false,
        published: false,
        started: false,
      };
    });
    return { employeeId: emp.id, displayName: emp.displayName, employeeCode: emp.employeeCode, cells };
  });
  return { from, to, dates, rows };
}

// ---- employee views ----

export function emptyShiftView(message: string, plannedDayType: PlannedDayType): TodayShiftView {
  return {
    shiftId: null,
    workDate: null,
    plannedDayType,
    scheduledStart: null,
    scheduledEnd: null,
    overnight: false,
    status: plannedDayType === "weeklyOff" ? "Weekly off" : "No shift",
    onLeave: false,
    lastPunch: null,
    openPunchIn: null,
    elapsedMinutes: null,
    nextAction: "none",
    canMarkLeave: false,
    requireSelfie: false,
    recordLocation: false,
    message,
  };
}

export function buildTodayShiftView(shift: Shift, shiftPunches: Punch[], cafe: Cafe, nowI: string): TodayShiftView {
  const { punchIn, punchOut } = effectivePunches(shiftPunches);
  const onLeave = isOnLeave(shift);
  const status = statusFor(shift, shiftPunches, nowI);
  const elig = leaveEligibility(shift, Boolean(punchIn || punchOut), nowI);

  let nextAction: TodayShiftView["nextAction"] = "none";
  if (onLeave) {
    nextAction = elig.canUndo ? "undo-leave" : "none";
  } else if (shift.plannedDayType === "working") {
    if (!punchIn) {
      const w =
        shift.expectedStart && shift.expectedEnd
          ? checkPunchInWindow(nowI, shift.expectedStart, shift.expectedEnd, shift.workDate, cafe.timeZone)
          : { allowed: false };
      if (w.allowed) nextAction = "punch-in";
    } else if (!punchOut) {
      nextAction = "punch-out";
    }
  }

  return {
    shiftId: shift.id,
    workDate: shift.workDate,
    plannedDayType: shift.plannedDayType,
    scheduledStart: shift.expectedStart,
    scheduledEnd: shift.expectedEnd,
    overnight: shift.overnight,
    status: STATUS_LABELS[status.status],
    onLeave,
    lastPunch: punchOut
      ? { direction: "out", at: punchOut.serverTime, verification: punchOut.verificationOutcome }
      : punchIn
        ? { direction: "in", at: punchIn.serverTime, verification: punchIn.verificationOutcome }
        : null,
    openPunchIn: punchIn && !punchOut ? punchIn.serverTime : null,
    elapsedMinutes:
      punchIn && punchOut
        ? elapsedMinutes(punchIn.serverTime, punchOut.serverTime)
        : punchIn
          ? elapsedMinutes(punchIn.serverTime, nowI)
          : null,
    nextAction,
    canMarkLeave: elig.canMark,
    requireSelfie: cafe.requireSelfie,
    recordLocation: cafe.locationRecordingEnabled,
    message: null,
  };
}

export function buildMyRoster(params: {
  today: string;
  timeZone: string;
  nowIso: string;
  employeeId: string;
  scheduleVersions: ScheduleVersion[];
  shifts: Shift[];
  punches: Punch[];
}): RosterDayView[] {
  const { today, timeZone: tz, nowIso: nowI, employeeId, scheduleVersions, shifts, punches } = params;
  const out: RosterDayView[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(today, i);
    const shift = shifts.find((s) => s.employeeId === employeeId && s.workDate === date && s.published);
    if (shift) {
      const sp = shiftPunchesSorted(punches, shift.id);
      const { punchIn, punchOut } = effectivePunches(sp);
      const elig = leaveEligibility(shift, Boolean(punchIn || punchOut), nowI);
      out.push({
        date,
        weekday: weekdayOf(date),
        plannedDayType: shift.plannedDayType,
        scheduledStart: shift.expectedStart ? formatLocalTime(shift.expectedStart, tz) : null,
        scheduledEnd: shift.expectedEnd ? formatLocalTime(shift.expectedEnd, tz) : null,
        onLeave: isOnLeave(shift),
        status: STATUS_LABELS[statusFor(shift, sp, nowI).status],
        canMarkLeave: elig.canMark,
        shiftId: shift.id,
      });
    } else {
      const planned = plannedCellFor(scheduleVersions, employeeId, date);
      out.push({
        date,
        weekday: weekdayOf(date),
        plannedDayType: planned.plannedDayType,
        scheduledStart: planned.startTime ?? null,
        scheduledEnd: planned.endTime ?? null,
        onLeave: false,
        status:
          planned.plannedDayType === "weeklyOff"
            ? "Weekly off"
            : planned.plannedDayType === "working"
              ? "Scheduled"
              : "Unscheduled",
        canMarkLeave: false,
        shiftId: null,
      });
    }
  }
  return out;
}

export function buildHistoryDay(shift: Shift, shiftPunches: Punch[], tz: string, nowI: string): HistoryDayView {
  const { punchIn, punchOut } = effectivePunches(shiftPunches);
  const status = statusFor(shift, shiftPunches, nowI);
  return {
    date: shift.workDate,
    status: STATUS_LABELS[status.status],
    punchIn: punchIn ? formatLocalTime(punchIn.serverTime, tz) : null,
    punchOut: punchOut ? formatLocalTime(punchOut.serverTime, tz) : null,
    workedMinutes: status.workedMinutes || null,
    flags: status.flags,
  };
}

export function buildReceipt(punch: Punch, shift: Shift, shiftPunches: Punch[], tz: string, nowI: string): PunchReceipt {
  const { punchIn, punchOut } = effectivePunches(shiftPunches);
  const status = statusFor(shift, shiftPunches, nowI);
  return {
    punchId: punch.id,
    direction: punch.direction,
    acceptedTime: toLocalIso(punch.serverTime, tz),
    verification: punch.verificationOutcome,
    receipt: `Punched ${punch.direction === "in" ? "in" : "out"} at ${formatLocalTime(punch.serverTime, tz)}`,
    newStatus: STATUS_LABELS[status.status],
    elapsedMinutes: punchIn && punchOut ? elapsedMinutes(punchIn.serverTime, punchOut.serverTime) : null,
  };
}

// ---- admin attendance ----

export function buildAttendanceRow(shift: Shift, emp: Employee, shiftPunches: Punch[], tz: string, nowI: string): AttendanceRow {
  const { punchIn, punchOut } = effectivePunches(shiftPunches);
  const status = statusFor(shift, shiftPunches, nowI);
  return {
    shiftId: shift.id,
    employeeId: emp.id,
    displayName: emp.displayName,
    employeeCode: emp.employeeCode,
    date: shift.workDate,
    plannedDayType: shift.plannedDayType,
    scheduledStart: shift.expectedStart ? formatLocalTime(shift.expectedStart, tz) : null,
    scheduledEnd: shift.expectedEnd ? formatLocalTime(shift.expectedEnd, tz) : null,
    punchIn: punchIn ? formatLocalTime(punchIn.serverTime, tz) : null,
    punchOut: punchOut ? formatLocalTime(punchOut.serverTime, tz) : null,
    punchInId: punchIn?.id ?? null,
    punchOutId: punchOut?.id ?? null,
    punchInEvidenceId: punchIn?.evidenceRef ?? null,
    punchOutEvidenceId: punchOut?.evidenceRef ?? null,
    workedMinutes: status.workedMinutes || null,
    status: status.status,
    flags: status.flags,
    onLeave: isOnLeave(shift),
    hasAdjustment: shiftPunches.some((p) => p.adjusted),
  };
}

export function buildDashboard(localDate: string, rows: AttendanceRow[]): TodayDashboard {
  return {
    localDate,
    scheduledHeadcount: rows.filter((r) => r.plannedDayType === "working").length,
    currentlyWorking: rows.filter((r) => r.status === "working").length,
    completedShifts: rows.filter((r) => r.status === "present").length,
    weeklyOffs: rows.filter((r) => r.status === "weekly-off").length,
    needsReview: rows.filter((r) => r.status === "missing-exit" || r.status === "absent").length,
    rows,
  };
}

function addHoursIso(iso: string, hours: number): string {
  return new Date(new Date(iso).getTime() + hours * 3600_000).toISOString();
}
