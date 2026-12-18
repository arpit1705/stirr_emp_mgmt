import { describe, it, expect } from "vitest";
import { buildMonthlyReport } from "../report";
import { localTimeToInstant } from "../time";
import type { Employee, Punch, Shift } from "../../data/types";

const TZ = "Asia/Kolkata";

/**
 * The R9 worked example for November 2026: 30 dates, 4 weekly offs (days 1, 8,
 * 15, 22), 26 planned workdays of which 22 present, 2 on leave (days 2, 3),
 * 1 absent (day 4) and 1 missing exit (day 5).
 */
function r9Example(): { employee: Employee; shifts: Shift[]; punches: Punch[] } {
  const employee: Employee = {
    id: "emp-riya",
    cafeId: "cafe",
    accountId: "acct-riya",
    displayName: "Riya Menon",
    employeeCode: "E003",
    login: "riya",
    joiningDate: "2026-10-01",
    invitationState: "active",
    activePeriods: [{ from: "2026-10-01", to: null }],
    createdAt: "2026-10-01T00:00:00.000Z",
  };
  const weeklyOff = new Set([1, 8, 15, 22]);
  const leave = new Set([2, 3]);
  const shifts: Shift[] = [];
  const punches: Punch[] = [];
  const punch = (shiftId: string, direction: "in" | "out", at: string): Punch => ({
    id: `${shiftId}-${direction}`,
    cafeId: "cafe",
    shiftId,
    employeeId: employee.id,
    direction,
    serverTime: at,
    actor: employee.accountId,
    verificationOutcome: "verified",
    policyVersion: 1,
    evidenceRef: null,
    adjusted: false,
    createdAt: at,
  });

  for (let day = 1; day <= 30; day++) {
    const date = `2026-11-${String(day).padStart(2, "0")}`;
    const off = weeklyOff.has(day);
    const id = `shift-${day}`;
    shifts.push({
      id,
      cafeId: "cafe",
      employeeId: employee.id,
      workDate: date,
      plannedDayType: off ? "weeklyOff" : "working",
      expectedStart: off ? null : localTimeToInstant(date, "09:00", TZ),
      expectedEnd: off ? null : localTimeToInstant(date, "17:00", TZ),
      overnight: false,
      scheduleVersionId: null,
      overrideReason: null,
      published: true,
      leaveMarkedAt: leave.has(day) ? localTimeToInstant(date, "08:00", TZ) : null,
      leaveMarkedBy: leave.has(day) ? employee.accountId : null,
      createdAt: "2026-10-31T00:00:00.000Z",
    });
    if (off || leave.has(day) || day === 4) continue;
    punches.push(punch(id, "in", localTimeToInstant(date, "09:00", TZ)));
    if (day !== 5) punches.push(punch(id, "out", localTimeToInstant(date, "17:00", TZ)));
  }
  return { employee, shifts, punches };
}

describe("R9 month-close worked example", () => {
  it("reproduces the 30-day November example for the reference employee", () => {
    const { employee, shifts, punches } = r9Example();
    const report = buildMonthlyReport({
      month: "2026-11",
      from: "2026-11-01",
      to: "2026-11-30",
      timeZone: TZ,
      nowIso: "2026-12-18T00:00:00.000Z",
      employees: [employee],
      shifts,
      punches,
    });
    const s = report.employees[0];
    expect(s.weeklyOffs).toBe(4);
    expect(s.plannedWorkingDays).toBe(26);
    expect(s.present).toBe(22);
    expect(s.onLeave).toBe(2);
    expect(s.absent).toBe(1);
    expect(s.openRecords).toBe(1); // the missing-exit day
    // 22 present days x 8h.
    expect(s.workedMinutes).toBe(22 * 8 * 60);
    expect(s.ledger).toHaveLength(30);
  });
});
