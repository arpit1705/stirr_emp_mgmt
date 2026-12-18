// Leave eligibility rules (R8). Leave is a daily attendance status an employee
// sets on their own scheduled shift.

import { DateTime } from "luxon";
import type { Shift } from "../data/types";

export interface LeaveEligibility {
  canMark: boolean;
  canUndo: boolean;
  reason?: string;
}

/**
 * Determine whether leave can be marked/undone on a shift.
 * - Allowed only on a working, published shift with no punch.
 * - Today or in the future, until the shift ends.
 * - Undo available until shift end while On leave.
 */
export function leaveEligibility(
  shift: Shift,
  hasAnyPunch: boolean,
  nowIso: string
): LeaveEligibility {
  const now = DateTime.fromISO(nowIso, { zone: "utc" });
  const end = shift.expectedEnd ? DateTime.fromISO(shift.expectedEnd, { zone: "utc" }) : null;
  const beforeEnd = end ? now <= end : false;
  const onLeave = Boolean(shift.leaveMarkedAt && shift.leaveMarkedBy);

  if (shift.plannedDayType !== "working") {
    return { canMark: false, canUndo: false, reason: "Leave is only available on working days." };
  }
  if (!shift.published) {
    return { canMark: false, canUndo: false, reason: "Shift is not published." };
  }

  if (onLeave) {
    return { canMark: false, canUndo: beforeEnd, reason: beforeEnd ? undefined : "Shift has ended." };
  }

  if (hasAnyPunch) {
    return { canMark: false, canUndo: false, reason: "A punch already exists for this shift." };
  }
  if (!beforeEnd) {
    return { canMark: false, canUndo: false, reason: "The shift has already ended." };
  }
  return { canMark: true, canUndo: false };
}
