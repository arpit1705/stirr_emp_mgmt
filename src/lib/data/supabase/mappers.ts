// Row shapes returned by Supabase (snake_case) and their mapping onto the app's
// domain types. Instants are normalized to UTC ISO with millisecond precision
// ("...T09:00:00.000Z") because the domain code compares them as strings.

import { DateTime } from "luxon";
import type {
  Account,
  ActivePeriod,
  AuditAction,
  AuditEntry,
  Cafe,
  Employee,
  InvitationState,
  PlannedDayType,
  Punch,
  PunchDirection,
  Role,
  ScheduleVersion,
  Shift,
  VerificationOutcome,
  Weekday,
  WeekdayPlan,
} from "../types";

/** Normalize a Postgres timestamptz string to "YYYY-MM-DDTHH:mm:ss.SSSZ". */
export function iso(value: string): string;
export function iso(value: string | null | undefined): string | null;
export function iso(value: string | null | undefined): string | null {
  if (value == null) return null;
  const dt = DateTime.fromISO(value, { setZone: true });
  return dt.isValid ? dt.toUTC().toISO()! : value;
}

export interface CafeRow {
  id: string;
  name: string;
  time_zone: string;
  location_recording_enabled: boolean;
  require_selfie: boolean;
  policy_version: number;
  setup_complete: boolean;
  created_at: string;
}

export interface AccountRow {
  id: string;
  cafe_id: string;
  role: Role;
  login: string;
  display_name: string;
  login_disabled: boolean;
}

export interface EmployeeRow {
  id: string;
  cafe_id: string;
  account_id: string;
  login: string;
  display_name: string;
  employee_code: string;
  joining_date: string;
  invitation_state: InvitationState;
  created_at: string;
  /** Periods as returned by app_employee_json(). */
  active_periods?: ActivePeriod[];
  /** Periods from an embedded employee_active_periods(...) select. */
  employee_active_periods?: { period_from: string; period_to: string | null }[];
}

export interface ScheduleWeekdayRow {
  weekday: number;
  weekly_off: boolean;
  start_time: string | null;
  end_time: string | null;
  overnight: boolean;
}

export interface ScheduleVersionRow {
  id: string;
  cafe_id: string;
  employee_id: string;
  effective_from: string;
  effective_to: string | null;
  version: number;
  created_at: string;
  /** Days as returned by app_schedule_json(). */
  weekdays?: WeekdayPlan[];
  /** Days from an embedded schedule_weekdays(...) select. */
  schedule_weekdays?: ScheduleWeekdayRow[];
}

export interface PunchRow {
  id: string;
  cafe_id: string;
  shift_id: string;
  employee_id: string;
  direction: PunchDirection;
  server_time: string;
  actor: string;
  verification_outcome: VerificationOutcome;
  policy_version: number;
  evidence_ref: string | null;
  adjusted: boolean;
  created_at: string;
}

export interface ShiftRow {
  id: string;
  cafe_id: string;
  employee_id: string;
  work_date: string;
  planned_day_type: PlannedDayType;
  expected_start: string | null;
  expected_end: string | null;
  overnight: boolean;
  schedule_version_id: string | null;
  override_reason: string | null;
  published: boolean;
  leave_marked_at: string | null;
  leave_marked_by: string | null;
  created_at: string;
  punches?: PunchRow[];
}

export interface AuditRow {
  id: string;
  cafe_id: string;
  action: AuditAction;
  actor: string | null;
  target: string | null;
  detail: string;
  created_at: string;
}

export interface EvidenceRow {
  id: string;
  cafe_id: string;
  employee_id: string;
  shift_id: string;
  bucket: string;
  object_key: string;
  mime_type: string;
  byte_size: number;
  created_at: string;
}

/** Columns clients may read from punches (coordinates are column-restricted). */
export const PUNCH_COLUMNS: string =
  "id,cafe_id,shift_id,employee_id,direction,server_time,actor,verification_outcome,policy_version,evidence_ref,adjusted,created_at";

/** Employee columns plus employment periods. */
export const EMPLOYEE_WITH_PERIODS: string = "*,employee_active_periods(period_from,period_to)";

/** Schedule version columns plus its seven days. */
export const SCHEDULE_WITH_DAYS: string = "*,schedule_weekdays(weekday,weekly_off,start_time,end_time,overnight)";

/** Shift columns plus their punches, for one round trip. */
export const SHIFT_WITH_PUNCHES: string = `*,punches(${PUNCH_COLUMNS})`;

export function toCafe(r: CafeRow): Cafe {
  return {
    id: r.id,
    name: r.name,
    timeZone: r.time_zone,
    locationRecordingEnabled: r.location_recording_enabled,
    requireSelfie: r.require_selfie,
    policyVersion: r.policy_version,
    setupComplete: r.setup_complete,
    createdAt: iso(r.created_at),
  };
}

export function toAccount(r: AccountRow, employeeId?: string): Account {
  return {
    id: r.id,
    cafeId: r.cafe_id,
    role: r.role,
    login: r.login,
    displayName: r.display_name,
    employeeId,
    loginDisabled: r.login_disabled,
  };
}

export function toEmployee(r: EmployeeRow): Employee {
  return {
    id: r.id,
    cafeId: r.cafe_id,
    accountId: r.account_id,
    displayName: r.display_name,
    employeeCode: r.employee_code,
    login: r.login,
    joiningDate: r.joining_date,
    invitationState: r.invitation_state,
    activePeriods: (
      r.active_periods ?? (r.employee_active_periods ?? []).map((p) => ({ from: p.period_from, to: p.period_to }))
    )
      .map((p) => ({ from: p.from, to: p.to ?? null }))
      .sort((a, b) => a.from.localeCompare(b.from)),
    createdAt: iso(r.created_at),
  };
}

export function toScheduleVersion(r: ScheduleVersionRow): ScheduleVersion {
  return {
    id: r.id,
    cafeId: r.cafe_id,
    employeeId: r.employee_id,
    effectiveFrom: r.effective_from,
    effectiveTo: r.effective_to,
    weekdays:
      r.weekdays ??
      (r.schedule_weekdays ?? [])
        .map((d): WeekdayPlan =>
          d.weekly_off
            ? { weekday: d.weekday as Weekday, weeklyOff: true }
            : {
                weekday: d.weekday as Weekday,
                weeklyOff: false,
                startTime: d.start_time ?? undefined,
                endTime: d.end_time ?? undefined,
                overnight: d.overnight,
              }
        )
        .sort((a, b) => a.weekday - b.weekday),
    version: r.version,
    createdAt: iso(r.created_at),
  };
}

export function toPunch(r: PunchRow): Punch {
  return {
    id: r.id,
    cafeId: r.cafe_id,
    shiftId: r.shift_id,
    employeeId: r.employee_id,
    direction: r.direction,
    serverTime: iso(r.server_time),
    actor: r.actor,
    verificationOutcome: r.verification_outcome,
    policyVersion: r.policy_version,
    evidenceRef: r.evidence_ref,
    adjusted: r.adjusted,
    createdAt: iso(r.created_at),
  };
}

export function toShift(r: ShiftRow): Shift {
  return {
    id: r.id,
    cafeId: r.cafe_id,
    employeeId: r.employee_id,
    workDate: r.work_date,
    plannedDayType: r.planned_day_type,
    expectedStart: iso(r.expected_start),
    expectedEnd: iso(r.expected_end),
    overnight: r.overnight,
    scheduleVersionId: r.schedule_version_id,
    overrideReason: r.override_reason,
    published: r.published,
    leaveMarkedAt: iso(r.leave_marked_at),
    leaveMarkedBy: r.leave_marked_by,
    createdAt: iso(r.created_at),
  };
}

/** Split shift rows with embedded punches into flat shift and punch lists. */
export function splitShifts(rows: ShiftRow[]): { shifts: Shift[]; punches: Punch[] } {
  const shifts: Shift[] = [];
  const punches: Punch[] = [];
  for (const r of rows) {
    shifts.push(toShift(r));
    for (const p of r.punches ?? []) punches.push(toPunch(p));
  }
  return { shifts, punches };
}

export function toAudit(r: AuditRow): AuditEntry {
  return {
    id: r.id,
    cafeId: r.cafe_id,
    action: r.action,
    actor: r.actor ?? "",
    target: r.target,
    detail: r.detail,
    createdAt: iso(r.created_at),
  };
}
