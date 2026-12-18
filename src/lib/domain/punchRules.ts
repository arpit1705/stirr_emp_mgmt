// Punch window and exception-flag rules (R6). Flags are informational and do
// not change actual worked hours.

import { DateTime } from "luxon";

const ENTRY_LEAD_MINUTES = 60; // window opens 60 min before scheduled start
const EXIT_GRACE_HOURS = 12; // exit allowed up to 12h past scheduled end

function diffMinutes(aIso: string, bIso: string): number {
  // b - a in minutes
  return DateTime.fromISO(bIso, { zone: "utc" }).diff(
    DateTime.fromISO(aIso, { zone: "utc" }),
    "minutes"
  ).minutes;
}

export interface WindowCheck {
  allowed: boolean;
  requiresReview: boolean;
  reason?: string;
}

/** Whether a punch-in is within the allowed window. */
export function checkPunchInWindow(
  nowIso: string,
  expectedStart: string,
  expectedEnd: string
): WindowCheck {
  const minsBeforeStart = diffMinutes(nowIso, expectedStart); // positive => before start
  const minsAfterEnd = diffMinutes(expectedEnd, nowIso); // positive => after end
  if (minsBeforeStart > ENTRY_LEAD_MINUTES) {
    return {
      allowed: false,
      requiresReview: false,
      reason: "Too early to punch in. The window opens 60 minutes before your start.",
    };
  }
  if (minsAfterEnd > 0) {
    return {
      allowed: false,
      requiresReview: true,
      reason: "The entry window has closed. Ask your manager to add this punch.",
    };
  }
  return { allowed: true, requiresReview: false };
}

/** Whether a punch-out is within the allowed window (needs a prior entry). */
export function checkPunchOutWindow(nowIso: string, expectedEnd: string): WindowCheck {
  const minsAfterEnd = diffMinutes(expectedEnd, nowIso);
  if (minsAfterEnd > EXIT_GRACE_HOURS * 60) {
    return {
      allowed: false,
      requiresReview: true,
      reason: "The exit window has closed. Ask your manager to correct this record.",
    };
  }
  return { allowed: true, requiresReview: false };
}

/** Flags for a punch-in relative to scheduled start. */
export function entryFlags(punchInIso: string, expectedStart: string): string[] {
  const flags: string[] = [];
  const delta = diffMinutes(expectedStart, punchInIso); // positive => after start
  if (delta > 0) flags.push("late-arrival");
  if (delta < 0) flags.push("early-entry");
  return flags;
}

/** Flags for a punch-out relative to scheduled end. */
export function exitFlags(punchOutIso: string, expectedEnd: string): string[] {
  const flags: string[] = [];
  const delta = diffMinutes(expectedEnd, punchOutIso); // positive => after end
  if (delta > 0) flags.push("overtime");
  if (delta < 0) flags.push("early-departure");
  return flags;
}

export const PUNCH_CONSTANTS = { ENTRY_LEAD_MINUTES, EXIT_GRACE_HOURS };
