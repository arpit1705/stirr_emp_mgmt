// Weekly schedule validation and deterministic shift generation (R3).

import type { WeekdayPlan, Weekday } from "../data/types";
import type { FieldError } from "../data/errors";
import { isOvernight, isValidTime, timesEqual } from "./time";

export const WEEKDAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** Default shift times for a new working day. */
export const DEFAULT_START_TIME = "11:00";
export const DEFAULT_END_TIME = "23:00";

/** The default 7-day plan for a new employee: every day working, 11:00 to 23:00. */
export function defaultWeek(): WeekdayPlan[] {
  return Array.from({ length: 7 }, (_, i) => ({
    weekday: i as Weekday,
    weeklyOff: false,
    startTime: DEFAULT_START_TIME,
    endTime: DEFAULT_END_TIME,
  }));
}

/**
 * Validate a 7-entry weekly plan.
 * - Working days require valid start and end times.
 * - Equal times are rejected.
 * - An earlier end indicates next day (overnight) and must be confirmed.
 */
export function validateWeek(
  weekdays: WeekdayPlan[],
  overnightConfirmed = false
): { errors: FieldError[]; normalized: WeekdayPlan[] } {
  const errors: FieldError[] = [];
  if (weekdays.length !== 7) {
    errors.push({ field: "weekdays", message: "Exactly seven days are required." });
  }
  const normalized: WeekdayPlan[] = weekdays.map((d) => {
    const field = WEEKDAY_LABELS[d.weekday];
    if (d.weeklyOff) {
      return { weekday: d.weekday, weeklyOff: true };
    }
    if (!d.startTime || !isValidTime(d.startTime)) {
      errors.push({ field, message: `${field}: a valid start time is required.` });
    }
    if (!d.endTime || !isValidTime(d.endTime)) {
      errors.push({ field, message: `${field}: a valid end time is required.` });
    }
    let overnight = false;
    if (d.startTime && d.endTime && isValidTime(d.startTime) && isValidTime(d.endTime)) {
      if (timesEqual(d.startTime, d.endTime)) {
        errors.push({ field, message: `${field}: start and end times cannot be equal.` });
      } else {
        overnight = isOvernight(d.startTime, d.endTime);
        if (overnight && !overnightConfirmed) {
          errors.push({
            field,
            message: `${field}: end is before start (overnight). Please confirm.`,
          });
        }
      }
    }
    return {
      weekday: d.weekday,
      weeklyOff: false,
      startTime: d.startTime,
      endTime: d.endTime,
      overnight,
    };
  });
  return { errors, normalized };
}

/** Lookup the plan for a given weekday. */
export function planForWeekday(weekdays: WeekdayPlan[], weekday: Weekday): WeekdayPlan | undefined {
  return weekdays.find((d) => d.weekday === weekday);
}
