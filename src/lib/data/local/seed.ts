// Seed database for the local store and tests.
//
// Creates:
// - A configured cafe (Asia/Kolkata), an active admin, and three employees.
// - Two operational employees with different weekly offs and shifts published
//   around "today" so dashboards and the employee Today view have data.
// - A reference employee reproducing the R9 30-day worked example for
//   November 2026 (30 days, 4 weekly offs, 22 present, 2 on leave, 1 absent,
//   1 missing exit).

import { v4 as uuid } from "uuid";
import type {
  Account,
  Cafe,
  Database,
  Employee,
  Punch,
  ScheduleVersion,
  Shift,
  Weekday,
  WeekdayPlan,
} from "../types";
import { hashPassword } from "../../trustedOps";
import { addDays, localTimeToInstant, todayLocalDate } from "../../domain/time";

const TZ = "Asia/Kolkata";

function workday(weekday: Weekday, start: string, end: string): WeekdayPlan {
  return { weekday, weeklyOff: false, startTime: start, endTime: end, overnight: end <= start };
}
function off(weekday: Weekday): WeekdayPlan {
  return { weekday, weeklyOff: true };
}

/** Build the full seed database. Deterministic apart from UUIDs and "today". */
export function buildSeed(): Database {
  const now = new Date().toISOString();
  const cafeId = uuid();
  const cafe: Cafe & { requireSelfie?: boolean } = {
    id: cafeId,
    name: "Stirr Café",
    timeZone: TZ,
    locationRecordingEnabled: true,
    policyVersion: 1,
    setupComplete: true,
    createdAt: now,
    requireSelfie: true,
  };

  const db: Database = {
    cafes: [cafe],
    accounts: [],
    employees: [],
    activationTokens: [],
    scheduleVersions: [],
    shifts: [],
    punches: [],
    adjustments: [],
    auditEntries: [],
    evidence: [],
    evidenceTokens: [],
    evidenceAccessTokens: [],
    sessions: [],
  };

  // Admin.
  const adminId = uuid();
  db.accounts.push({
    id: adminId,
    cafeId,
    role: "admin",
    login: "admin",
    displayName: "Café Manager",
    passwordHash: hashPassword("admin123"),
    loginDisabled: false,
  });

  const today = todayLocalDate(TZ);

  // Operational employees.
  const aarav = makeEmployee(db, cafeId, {
    displayName: "Aarav Shah",
    code: "E001",
    login: "aarav",
    joiningDate: addDays(today, -40),
    password: "pass123",
    // Weekly off Sunday; works Mon-Sat 09:00-17:00.
    week: [off(0), workday(1, "09:00", "17:00"), workday(2, "09:00", "17:00"), workday(3, "09:00", "17:00"), workday(4, "09:00", "17:00"), workday(5, "09:00", "17:00"), workday(6, "09:00", "17:00")],
  });
  const diya = makeEmployee(db, cafeId, {
    displayName: "Diya Nair",
    code: "E002",
    login: "diya",
    joiningDate: addDays(today, -40),
    password: "pass123",
    // Weekly off Monday; works other days 10:00-18:00.
    week: [workday(0, "10:00", "18:00"), off(1), workday(2, "10:00", "18:00"), workday(3, "10:00", "18:00"), workday(4, "10:00", "18:00"), workday(5, "10:00", "18:00"), workday(6, "10:00", "18:00")],
  });

  // Publish shifts for the current window (today-3 .. today+6).
  for (let i = -3; i <= 6; i++) {
    const date = addDays(today, i);
    publishFromWeek(db, cafeId, aarav, date);
    publishFromWeek(db, cafeId, diya, date);
  }

  // Reference employee for the R9 example (November 2026).
  const riya = makeEmployee(db, cafeId, {
    displayName: "Riya Menon",
    code: "E003",
    login: "riya",
    joiningDate: "2026-10-01",
    password: "pass123",
    week: [off(0), workday(1, "09:00", "17:00"), workday(2, "09:00", "17:00"), workday(3, "09:00", "17:00"), workday(4, "09:00", "17:00"), workday(5, "09:00", "17:00"), workday(6, "09:00", "17:00")],
  });
  seedR9Example(db, cafeId, riya);

  return db;
}

interface EmployeeSpec {
  displayName: string;
  code: string;
  login: string;
  joiningDate: string;
  password: string;
  week: WeekdayPlan[];
}

function makeEmployee(db: Database, cafeId: string, spec: EmployeeSpec): Employee {
  const accountId = uuid();
  const employeeId = uuid();
  const account: Account = {
    id: accountId,
    cafeId,
    role: "employee",
    login: spec.login,
    displayName: spec.displayName,
    employeeId,
    passwordHash: hashPassword(spec.password),
    loginDisabled: false,
  };
  const employee: Employee = {
    id: employeeId,
    cafeId,
    accountId,
    displayName: spec.displayName,
    employeeCode: spec.code,
    login: spec.login,
    joiningDate: spec.joiningDate,
    invitationState: "active",
    activePeriods: [{ from: spec.joiningDate, to: null }],
    createdAt: new Date().toISOString(),
  };
  const schedule: ScheduleVersion = {
    id: uuid(),
    cafeId,
    employeeId,
    effectiveFrom: spec.joiningDate,
    effectiveTo: null,
    weekdays: spec.week,
    version: 1,
    createdAt: new Date().toISOString(),
  };
  db.accounts.push(account);
  db.employees.push(employee);
  db.scheduleVersions.push(schedule);
  return employee;
}

/** Publish a shift for a given local date from the employee's recurring week. */
function publishFromWeek(db: Database, cafeId: string, emp: Employee, date: string): void {
  const sched = db.scheduleVersions.find((s) => s.employeeId === emp.id)!;
  const weekday = (new Date(date + "T00:00:00").getDay()) as Weekday;
  const plan = sched.weekdays.find((w) => w.weekday === weekday)!;
  const shift: Shift = {
    id: uuid(),
    cafeId,
    employeeId: emp.id,
    workDate: date,
    plannedDayType: plan.weeklyOff ? "weeklyOff" : "working",
    expectedStart: plan.weeklyOff ? null : localTimeToInstant(date, plan.startTime!, TZ),
    expectedEnd: plan.weeklyOff ? null : localTimeToInstant(date, plan.endTime!, TZ, plan.overnight),
    overnight: Boolean(plan.overnight),
    scheduleVersionId: sched.id,
    overrideReason: null,
    published: true,
    leaveMarkedAt: null,
    leaveMarkedBy: null,
    createdAt: new Date().toISOString(),
  };
  db.shifts.push(shift);
}

/**
 * Reproduce the R9 worked example for November 2026:
 * 30 dates, 4 weekly offs (days 1, 8, 15, 22), 26 planned workdays of which
 * 22 present, 2 on leave (days 2, 3), 1 absent (day 4), 1 missing exit (day 5).
 */
function seedR9Example(db: Database, cafeId: string, emp: Employee): void {
  const weeklyOffDays = new Set([1, 8, 15, 22]);
  const leaveDays = new Set([2, 3]);
  const absentDay = 4;
  const missingExitDay = 5;
  const now = new Date().toISOString();

  for (let day = 1; day <= 30; day++) {
    const date = `2026-11-${String(day).padStart(2, "0")}`;
    const weeklyOff = weeklyOffDays.has(day);
    const shift: Shift = {
      id: uuid(),
      cafeId,
      employeeId: emp.id,
      workDate: date,
      plannedDayType: weeklyOff ? "weeklyOff" : "working",
      expectedStart: weeklyOff ? null : localTimeToInstant(date, "09:00", TZ),
      expectedEnd: weeklyOff ? null : localTimeToInstant(date, "17:00", TZ),
      overnight: false,
      scheduleVersionId: null,
      overrideReason: null,
      published: true,
      leaveMarkedAt: leaveDays.has(day) ? localTimeToInstant(date, "08:00", TZ) : null,
      leaveMarkedBy: leaveDays.has(day) ? emp.accountId : null,
      createdAt: now,
    };
    db.shifts.push(shift);

    if (weeklyOff || leaveDays.has(day) || day === absentDay) continue;

    // Punch in for working, non-leave, non-absent days.
    db.punches.push(makePunch(cafeId, shift.id, emp.id, "in", localTimeToInstant(date, "09:00", TZ)));
    if (day !== missingExitDay) {
      db.punches.push(makePunch(cafeId, shift.id, emp.id, "out", localTimeToInstant(date, "17:00", TZ)));
    }
  }
}

function makePunch(
  cafeId: string,
  shiftId: string,
  employeeId: string,
  direction: "in" | "out",
  instant: string
): Punch {
  return {
    id: uuid(),
    cafeId,
    shiftId,
    employeeId,
    direction,
    serverTime: instant,
    actor: employeeId,
    requestKey: uuid(),
    verificationOutcome: "verified",
    policyVersion: 1,
    evidenceRef: null,
    latitude: null,
    longitude: null,
    accuracy: null,
    locationCaptureTime: null,
    adjusted: false,
    createdAt: instant,
  };
}
