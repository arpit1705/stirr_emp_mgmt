import { describe, it, expect } from "vitest";
import { buildSeed } from "../../data/local/seed";
import { buildMonthlyReport } from "../report";

describe("R9 month-close worked example", () => {
  it("reproduces the 30-day November example for the reference employee", () => {
    const db = buildSeed();
    const riya = db.employees.find((e) => e.employeeCode === "E003")!;
    const report = buildMonthlyReport({
      month: "2026-11",
      from: "2026-11-01",
      to: "2026-11-30",
      timeZone: "Asia/Kolkata",
      nowIso: "2026-12-18T00:00:00.000Z",
      employees: [riya],
      shifts: db.shifts.filter((s) => s.published),
      punches: db.punches,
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
