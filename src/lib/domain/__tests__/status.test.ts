import { describe, it, expect } from "vitest";
import { deriveDayStatus, aggregateTotals } from "../status";
import { localTimeToInstant, elapsedMinutes } from "../time";

const TZ = "Asia/Kolkata";
const D = "2026-11-10";
const start = localTimeToInstant(D, "09:00", TZ);
const end = localTimeToInstant(D, "17:00", TZ);
const past = "2026-12-31T00:00:00.000Z"; // well after the shift

describe("deriveDayStatus (R9)", () => {
  it("weekly off", () => {
    expect(deriveDayStatus({ plannedDayType: "weeklyOff", expectedStart: null, expectedEnd: null, punchInIso: null, punchOutIso: null, onLeave: false, nowIso: past }).status).toBe("weekly-off");
  });

  it("on leave counts zero minutes", () => {
    const r = deriveDayStatus({ plannedDayType: "working", expectedStart: start, expectedEnd: end, punchInIso: null, punchOutIso: null, onLeave: true, nowIso: past });
    expect(r.status).toBe("on-leave");
    expect(r.workedMinutes).toBe(0);
  });

  it("present with a valid pair (R4 example 09:03-17:08 = 8h05)", () => {
    const pin = localTimeToInstant(D, "09:03", TZ);
    const pout = localTimeToInstant(D, "17:08", TZ);
    const r = deriveDayStatus({ plannedDayType: "working", expectedStart: start, expectedEnd: end, punchInIso: pin, punchOutIso: pout, onLeave: false, nowIso: past });
    expect(r.status).toBe("present");
    expect(r.workedMinutes).toBe(8 * 60 + 5);
    expect(elapsedMinutes(pin, pout)).toBe(485);
  });

  it("corrected exit 17:00 gives 7h57", () => {
    const pin = localTimeToInstant(D, "09:03", TZ);
    const pout = localTimeToInstant(D, "17:00", TZ);
    const r = deriveDayStatus({ plannedDayType: "working", expectedStart: start, expectedEnd: end, punchInIso: pin, punchOutIso: pout, onLeave: false, nowIso: past });
    expect(r.workedMinutes).toBe(7 * 60 + 57);
  });

  it("missing exit is an open record", () => {
    const pin = localTimeToInstant(D, "09:00", TZ);
    const r = deriveDayStatus({ plannedDayType: "working", expectedStart: start, expectedEnd: end, punchInIso: pin, punchOutIso: null, onLeave: false, nowIso: past });
    expect(r.status).toBe("missing-exit");
    expect(r.openRecord).toBe(true);
    expect(r.workedMinutes).toBe(0);
  });

  it("absent after end with no entry", () => {
    const r = deriveDayStatus({ plannedDayType: "working", expectedStart: start, expectedEnd: end, punchInIso: null, punchOutIso: null, onLeave: false, nowIso: past });
    expect(r.status).toBe("absent");
  });

  it("upcoming before start", () => {
    const beforeStart = localTimeToInstant(D, "06:00", TZ);
    const r = deriveDayStatus({ plannedDayType: "working", expectedStart: start, expectedEnd: end, punchInIso: null, punchOutIso: null, onLeave: false, nowIso: beforeStart });
    expect(r.status).toBe("upcoming");
  });

  it("late arrival flag", () => {
    const pin = localTimeToInstant(D, "09:30", TZ);
    const pout = localTimeToInstant(D, "17:00", TZ);
    const r = deriveDayStatus({ plannedDayType: "working", expectedStart: start, expectedEnd: end, punchInIso: pin, punchOutIso: pout, onLeave: false, nowIso: past });
    expect(r.flags).toContain("late-arrival");
    expect(r.status).toBe("present");
  });
});

describe("aggregateTotals", () => {
  it("sums a small mix", () => {
    const totals = aggregateTotals([
      { status: "present", workedMinutes: 480, flags: [], openRecord: false },
      { status: "present", workedMinutes: 480, flags: ["late-arrival"], openRecord: false },
      { status: "absent", workedMinutes: 0, flags: [], openRecord: false },
      { status: "weekly-off", workedMinutes: 0, flags: [], openRecord: false },
      { status: "on-leave", workedMinutes: 0, flags: [], openRecord: false },
      { status: "missing-exit", workedMinutes: 0, flags: [], openRecord: true },
    ]);
    expect(totals.present).toBe(2);
    expect(totals.absent).toBe(1);
    expect(totals.weeklyOffs).toBe(1);
    expect(totals.onLeave).toBe(1);
    expect(totals.openRecords).toBe(1);
    expect(totals.lateArrivals).toBe(1);
    expect(totals.workedMinutes).toBe(960);
    expect(totals.plannedWorkingDays).toBe(5); // excludes weekly off
  });
});
