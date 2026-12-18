import { describe, it, expect } from "vitest";
import { validateWeek, defaultWeek } from "../schedule";
import { checkPunchInWindow, checkPunchOutWindow, entryFlags, exitFlags } from "../punchRules";
import { leaveEligibility } from "../leaveRules";
import { localTimeToInstant } from "../time";
import type { Shift, WeekdayPlan } from "../../data/types";

const TZ = "Asia/Kolkata";
const D = "2026-11-10";
const start = localTimeToInstant(D, "09:00", TZ);
const end = localTimeToInstant(D, "17:00", TZ);

describe("validateWeek (R3)", () => {
  it("rejects equal start and end times", () => {
    const week: WeekdayPlan[] = defaultWeek();
    week[1] = { weekday: 1, weeklyOff: false, startTime: "09:00", endTime: "09:00" };
    const { errors } = validateWeek(week, true);
    expect(errors.some((e) => e.message.includes("equal"))).toBe(true);
  });

  it("flags overnight shifts and requires confirmation", () => {
    const week: WeekdayPlan[] = defaultWeek();
    week[1] = { weekday: 1, weeklyOff: false, startTime: "22:00", endTime: "06:00" };
    const unconfirmed = validateWeek(week, false);
    expect(unconfirmed.errors.some((e) => e.message.includes("confirm"))).toBe(true);
    const confirmed = validateWeek(week, true);
    expect(confirmed.normalized[1].overnight).toBe(true);
    expect(confirmed.errors.length).toBe(0);
  });
});

describe("punch windows and flags (R6)", () => {
  it("opens at 06:00 local for shifts starting later in the day", () => {
    const tooEarly = localTimeToInstant(D, "05:59", TZ);
    const check = checkPunchInWindow(tooEarly, start, end, D, TZ);
    expect(check.allowed).toBe(false);
    expect(check.reason).toContain("06:00");
    const ok = localTimeToInstant(D, "06:00", TZ);
    expect(checkPunchInWindow(ok, start, end, D, TZ).allowed).toBe(true);
  });

  it("opens 60 minutes before start when that is earlier than 06:00", () => {
    const earlyStart = localTimeToInstant(D, "05:30", TZ);
    const earlyEnd = localTimeToInstant(D, "13:30", TZ);
    expect(checkPunchInWindow(localTimeToInstant(D, "04:29", TZ), earlyStart, earlyEnd, D, TZ).allowed).toBe(false);
    expect(checkPunchInWindow(localTimeToInstant(D, "04:30", TZ), earlyStart, earlyEnd, D, TZ).allowed).toBe(true);
  });

  it("requires review after the entry window closes", () => {
    const late = localTimeToInstant(D, "17:30", TZ);
    const check = checkPunchInWindow(late, start, end, D, TZ);
    expect(check.allowed).toBe(false);
    expect(check.requiresReview).toBe(true);
  });

  it("allows exit up to 12h past end then requires review", () => {
    const within = localTimeToInstant(D, "20:00", TZ);
    expect(checkPunchOutWindow(within, end).allowed).toBe(true);
    const next = localTimeToInstant("2026-11-11", "06:00", TZ); // ~13h after 17:00
    expect(checkPunchOutWindow(next, end).requiresReview).toBe(true);
  });

  it("computes late and overtime flags", () => {
    expect(entryFlags(localTimeToInstant(D, "09:30", TZ), start)).toContain("late-arrival");
    expect(entryFlags(localTimeToInstant(D, "08:45", TZ), start)).toContain("early-entry");
    expect(exitFlags(localTimeToInstant(D, "18:00", TZ), end)).toContain("overtime");
    expect(exitFlags(localTimeToInstant(D, "16:00", TZ), end)).toContain("early-departure");
  });
});

describe("leave eligibility (R8)", () => {
  const baseShift: Shift = {
    id: "s1", cafeId: "c", employeeId: "e", workDate: D, plannedDayType: "working",
    expectedStart: start, expectedEnd: end, overnight: false, scheduleVersionId: null,
    overrideReason: null, published: true, leaveMarkedAt: null, leaveMarkedBy: null, createdAt: start,
  };
  const before = localTimeToInstant(D, "06:00", TZ);
  const after = localTimeToInstant(D, "23:00", TZ);

  it("allows marking a future working shift with no punch", () => {
    expect(leaveEligibility(baseShift, false, before).canMark).toBe(true);
  });
  it("blocks marking when a punch exists", () => {
    expect(leaveEligibility(baseShift, true, before).canMark).toBe(false);
  });
  it("blocks marking after shift end", () => {
    expect(leaveEligibility(baseShift, false, after).canMark).toBe(false);
  });
  it("offers undo until end while on leave", () => {
    const onLeave = { ...baseShift, leaveMarkedAt: before, leaveMarkedBy: "e" };
    expect(leaveEligibility(onLeave, false, before).canUndo).toBe(true);
    expect(leaveEligibility(onLeave, false, after).canUndo).toBe(false);
  });
  it("blocks leave on a weekly off", () => {
    const off = { ...baseShift, plannedDayType: "weeklyOff" as const };
    expect(leaveEligibility(off, false, before).canMark).toBe(false);
  });
});
