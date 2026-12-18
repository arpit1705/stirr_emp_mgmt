// Request/response DTOs for the DataClient. These mirror the PRD service
// contract. Durations are integer minutes; dates are YYYY-MM-DD; instants are
// ISO 8601 with offset.

import type {
  Account,
  Adjustment,
  Cafe,
  Employee,
  Evidence,
  PlannedDayType,
  PunchDirection,
  Role,
  ScheduleVersion,
  VerificationOutcome,
  Weekday,
  WeekdayPlan,
} from "./types";

export interface MeResult {
  account: Account;
  cafe: Cafe;
  employee: Employee | null;
  role: Role;
  permissions: {
    canAdministerCafe: boolean;
    locationRecordingEnabled: boolean;
    requireSelfie: boolean;
  };
}

export interface ActivationInfo {
  token: string;
  purpose: "admin-setup" | "employee-activation";
  cafeName?: string;
  displayName?: string;
  login?: string;
  used: boolean;
}

export interface AdminSetupInput {
  cafeName: string;
  timeZone: string;
  recordLocation: boolean;
  requireSelfie: boolean;
  adminDisplayName: string;
  adminLogin: string;
  password: string;
}

export interface CreateEmployeeInput {
  displayName: string;
  employeeCode: string;
  /** Login identifier (user id) chosen by the admin. */
  login: string;
  /** Password set by the admin; stored with the account. */
  password: string;
  joiningDate: string;
  weekdays: WeekdayPlan[];
}

export interface UpdateEmployeeInput {
  displayName?: string;
  employeeCode?: string;
  login?: string;
  /** When provided and non-empty, resets the employee's password. */
  password?: string;
}

export interface SetScheduleInput {
  effectiveFrom: string;
  weekdays: WeekdayPlan[];
  version: number;
}

export interface DeactivateEmployeeInput {
  confirmName: string;
  lastWorkingDate: string;
}

// ---- Roster ----

export interface RosterCell {
  date: string; // YYYY-MM-DD
  weekday: Weekday;
  plannedDayType: PlannedDayType;
  startTime?: string;
  endTime?: string;
  overnight?: boolean;
  isOverride: boolean;
  published: boolean;
  shiftId?: string;
  started: boolean; // frozen against edits
}

export interface RosterRow {
  employeeId: string;
  displayName: string;
  employeeCode: string;
  cells: RosterCell[];
}

export interface RosterResult {
  from: string;
  to: string;
  dates: string[];
  rows: RosterRow[];
}

export interface RosterExceptionInput {
  plannedDayType: "working" | "weeklyOff";
  startTime?: string;
  endTime?: string;
  reason: string;
}

export interface PublishRosterInput {
  from: string;
  to: string;
}

export interface PublishRosterResult {
  affected: number;
  created: number;
  updated: number;
  skippedFrozen: number;
  errors: { employeeId: string; date: string; message: string }[];
}

// ---- Today / employee ----

export type NextAction =
  | "punch-in"
  | "punch-out"
  | "mark-leave"
  | "undo-leave"
  | "none";

export interface TodayShiftView {
  shiftId: string | null;
  workDate: string | null;
  plannedDayType: PlannedDayType | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  overnight: boolean;
  status: string; // human readable status label
  onLeave: boolean;
  lastPunch: {
    direction: PunchDirection;
    at: string;
    verification: VerificationOutcome;
  } | null;
  openPunchIn: string | null;
  elapsedMinutes: number | null;
  nextAction: NextAction;
  canMarkLeave: boolean;
  requireSelfie: boolean;
  recordLocation: boolean;
  message: string | null; // e.g. "No shift assigned. Contact your manager."
}

export interface TodayResult {
  serverTime: string;
  cafeName: string;
  timeZone: string;
  localDate: string;
  displayName: string;
  shift: TodayShiftView;
}

export interface RosterDayView {
  date: string;
  weekday: Weekday;
  plannedDayType: PlannedDayType;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  onLeave: boolean;
  status: string;
  canMarkLeave: boolean;
  shiftId: string | null;
}

export interface HistoryDayView {
  date: string;
  status: string;
  punchIn: string | null;
  punchOut: string | null;
  workedMinutes: number | null;
  flags: string[];
}

// ---- Evidence + punches ----

export interface CaptureEvidenceInput {
  shiftId: string;
  dataUrl: string;
  mimeType: string;
  byteSize: number;
}

export interface CaptureEvidenceResult {
  evidenceToken: string;
  expiresAt: string;
}

export interface PunchPosition {
  latitude: number;
  longitude: number;
  accuracy: number;
  captureTime: string;
}

export interface CreatePunchInput {
  shiftId: string;
  direction: PunchDirection;
  evidenceToken?: string | null;
  position?: PunchPosition | null;
  idempotencyKey: string;
  /** True when the device reported location permission denied/unavailable. */
  locationUnavailable?: boolean;
}

export interface PunchReceipt {
  punchId: string;
  direction: PunchDirection;
  acceptedTime: string; // ISO with offset (cafe time)
  verification: VerificationOutcome;
  receipt: string; // e.g. "Punched in at 09:03"
  newStatus: string;
  elapsedMinutes: number | null;
}

// ---- Attendance (admin) ----

export type AttendanceStatus =
  | "upcoming"
  | "awaiting-entry"
  | "absent"
  | "working"
  | "missing-exit"
  | "present"
  | "weekly-off"
  | "on-leave"
  | "unscheduled";

export interface AttendanceRow {
  shiftId: string | null;
  employeeId: string;
  displayName: string;
  employeeCode: string;
  date: string;
  plannedDayType: PlannedDayType;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  punchIn: string | null;
  punchOut: string | null;
  punchInId: string | null;
  punchOutId: string | null;
  punchInEvidenceId: string | null;
  punchOutEvidenceId: string | null;
  workedMinutes: number | null;
  status: AttendanceStatus;
  flags: string[];
  onLeave: boolean;
  hasAdjustment: boolean;
}

export interface AttendanceQuery {
  from: string;
  to: string;
  employeeId?: string;
  status?: AttendanceStatus;
}

export interface AdjustmentChange {
  action: "add" | "edit" | "remove";
  direction: PunchDirection;
  /** New local time "HH:mm" for add/edit. */
  time?: string;
  /** Punch id for edit/remove. */
  punchId?: string;
}

export interface AddAdjustmentInput {
  reason: string;
  changes: AdjustmentChange[];
}

export interface EvidenceAccessResult {
  accessToken: string;
  expiresAt: string;
}

/** Evidence photo plus the location detail captured on its punch (R7). */
export interface EvidenceDetail {
  evidence: import("./types").Evidence;
  verification: VerificationOutcome;
  /** Punch server instant (UTC ISO) and the cafe time zone for display. */
  serverTime: string;
  timeZone: string;
  location: {
    recordingOff: boolean;
    available: boolean;
    latitude: number | null;
    longitude: number | null;
    accuracy: number | null;
    captureTime: string | null;
  };
}

// ---- Reports (R9) ----

export interface LedgerDay {
  date: string;
  dayType: "working" | "weekly-off" | "on-leave" | "unscheduled";
  plannedStart: string | null;
  plannedEnd: string | null;
  actualIn: string | null;
  actualOut: string | null;
  status: AttendanceStatus;
  workedMinutes: number;
  flags: string[];
  adjusted: boolean;
  verification: VerificationOutcome | null;
}

export interface MonthlyEmployeeSummary {
  employeeId: string;
  displayName: string;
  employeeCode: string;
  plannedWorkingDays: number;
  present: number;
  absent: number;
  openRecords: number;
  weeklyOffs: number;
  onLeave: number;
  lateArrivals: number;
  workedMinutes: number;
  ledger: LedgerDay[];
}

export interface MonthlyReport {
  month: string; // YYYY-MM
  timeZone: string;
  generatedAt: string;
  employees: MonthlyEmployeeSummary[];
}

export type CsvKind = "summary" | "daily";

// ---- Settings ----

export interface CafeSettings {
  name: string;
  timeZone: string;
  locationRecordingEnabled: boolean;
  requireSelfie: boolean;
  policyVersion: number;
}

export interface UpdateSettingsInput {
  name?: string;
  timeZone?: string;
  locationRecordingEnabled?: boolean;
  requireSelfie?: boolean;
}

// ---- Admin dashboard (R1) ----

export interface TodayDashboard {
  localDate: string;
  scheduledHeadcount: number;
  currentlyWorking: number;
  completedShifts: number;
  weeklyOffs: number;
  needsReview: number;
  rows: AttendanceRow[];
}

export type { ScheduleVersion, Adjustment, Evidence, PunchDirection, VerificationOutcome };
