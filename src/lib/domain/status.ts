// Attendance status derivation and month-close totals (R9).
//
// Status definitions:
// - Weekly off, On leave and Unscheduled are separate day types.
// - For working days: Upcoming before start; Awaiting entry during the shift
//   with no punch; Absent after end with no entry.
// - Working = an open punch before scheduled end.
// - Missing exit = an open punch after end.
// - A valid in/out pair = Present. We never invent a departure.
// - Unpaired entries contribute no hours but remain visible.
// Totals: sum elapsed seconds across valid pairs before rounding to minutes.

import type { AttendanceStatus } from "../data/dto";
import type { PlannedDayType } from "../data/types";
import { DateTime } from "luxon";
import { elapsedSeconds } from "./time";
import { entryFlags, exitFlags } from "./punchRules";

export interface DayStatusInput {
  plannedDayType: PlannedDayType;
  expectedStart: string | null;
  expectedEnd: string | null;
  punchInIso: string | null;
  punchOutIso: string | null;
  onLeave: boolean;
  nowIso: string;
}

export interface DayStatusResult {
  status: AttendanceStatus;
  workedMinutes: number;
  flags: string[];
  /** True when there is an open/unpaired record needing review. */
  openRecord: boolean;
}

export function deriveDayStatus(input: DayStatusInput): DayStatusResult {
  const { plannedDayType, expectedStart, expectedEnd, punchInIso, punchOutIso, onLeave, nowIso } =
    input;

  if (onLeave) {
    return { status: "on-leave", workedMinutes: 0, flags: [], openRecord: false };
  }
  if (plannedDayType === "weeklyOff") {
    return { status: "weekly-off", workedMinutes: 0, flags: [], openRecord: false };
  }
  if (plannedDayType === "unscheduled") {
    return { status: "unscheduled", workedMinutes: 0, flags: [], openRecord: false };
  }

  // Working day.
  const now = DateTime.fromISO(nowIso, { zone: "utc" });
  const end = expectedEnd ? DateTime.fromISO(expectedEnd, { zone: "utc" }) : null;
  const start = expectedStart ? DateTime.fromISO(expectedStart, { zone: "utc" }) : null;
  const afterEnd = end ? now > end : false;
  const afterStart = start ? now >= start : false;

  const flags: string[] = [];
  if (punchInIso && expectedStart) flags.push(...entryFlags(punchInIso, expectedStart));
  if (punchOutIso && expectedEnd) flags.push(...exitFlags(punchOutIso, expectedEnd));

  // Present: a valid pair.
  if (punchInIso && punchOutIso) {
    const seconds = elapsedSeconds(punchInIso, punchOutIso);
    return {
      status: "present",
      workedMinutes: Math.round(seconds / 60),
      flags,
      openRecord: false,
    };
  }

  // Open punch (entry without exit).
  if (punchInIso && !punchOutIso) {
    if (afterEnd) {
      return { status: "missing-exit", workedMinutes: 0, flags, openRecord: true };
    }
    return { status: "working", workedMinutes: 0, flags, openRecord: true };
  }

  // No entry.
  if (afterEnd) {
    return { status: "absent", workedMinutes: 0, flags: [], openRecord: false };
  }
  if (afterStart) {
    return { status: "awaiting-entry", workedMinutes: 0, flags: [], openRecord: false };
  }
  return { status: "upcoming", workedMinutes: 0, flags: [], openRecord: false };
}

export interface Totals {
  plannedWorkingDays: number; // planned working days before leave
  present: number;
  absent: number;
  openRecords: number;
  weeklyOffs: number;
  onLeave: number;
  lateArrivals: number;
  workedMinutes: number;
}

/** Aggregate per-day results into month totals (R9). */
export function aggregateTotals(days: DayStatusResult[]): Totals {
  const totals: Totals = {
    plannedWorkingDays: 0,
    present: 0,
    absent: 0,
    openRecords: 0,
    weeklyOffs: 0,
    onLeave: 0,
    lateArrivals: 0,
    workedMinutes: 0,
  };
  for (const d of days) {
    switch (d.status) {
      case "weekly-off":
        totals.weeklyOffs += 1;
        break;
      case "on-leave":
        totals.onLeave += 1;
        // Planned working days count days planned to work *before* leave.
        totals.plannedWorkingDays += 1;
        break;
      case "unscheduled":
        break;
      case "present":
        totals.present += 1;
        totals.plannedWorkingDays += 1;
        totals.workedMinutes += d.workedMinutes;
        break;
      case "absent":
        totals.absent += 1;
        totals.plannedWorkingDays += 1;
        break;
      case "missing-exit":
      case "working":
        totals.openRecords += 1;
        totals.plannedWorkingDays += 1;
        break;
      case "upcoming":
      case "awaiting-entry":
        totals.plannedWorkingDays += 1;
        break;
    }
    if (d.flags.includes("late-arrival")) totals.lateArrivals += 1;
  }
  return totals;
}

export const STATUS_LABELS: Record<AttendanceStatus, string> = {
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

export const FLAG_LABELS: Record<string, string> = {
  "late-arrival": "Late arrival",
  "early-entry": "Early entry",
  "early-departure": "Early departure",
  overtime: "Overtime",
};
