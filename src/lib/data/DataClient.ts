// The single data-access interface the whole app depends on. The local
// IndexedDB store implements it today; a Supabase client will implement the
// same interface later with zero changes to the UI or domain logic.

import type { Session } from "./types";
import type {
  ActivationInfo,
  AddAdjustmentInput,
  AdminSetupInput,
  AttendanceQuery,
  AttendanceRow,
  CafeSettings,
  CaptureEvidenceInput,
  CaptureEvidenceResult,
  CreateEmployeeInput,
  CreatePunchInput,
  CsvKind,
  DeactivateEmployeeInput,
  EvidenceAccessResult,
  EvidenceDetail,
  HistoryDayView,
  MeResult,
  MonthlyReport,
  PublishRosterInput,
  PublishRosterResult,
  PunchReceipt,
  RosterDayView,
  RosterExceptionInput,
  RosterResult,
  ScheduleVersion,
  SetScheduleInput,
  TodayDashboard,
  TodayResult,
  UpdateEmployeeInput,
  UpdateSettingsInput,
} from "./dto";
import type { AuditEntry, Employee } from "./types";

/** A resolved, validated authentication context passed to each operation. */
export type Ctx = { token: string };

export interface DataClient {
  // ---- Bootstrap / auth / setup ----
  /** Returns the admin setup token if the cafe still needs first-admin setup. */
  getPendingAdminSetup(): Promise<string | null>;
  getActivation(token: string): Promise<ActivationInfo>;
  completeAdminSetup(token: string, input: AdminSetupInput): Promise<Session>;
  activateEmployee(token: string, password: string): Promise<Session>;
  createSession(login: string, password: string): Promise<Session>;
  deleteSession(ctx: Ctx): Promise<void>;
  getMe(ctx: Ctx): Promise<MeResult>;

  // ---- Employees (admin) ----
  listEmployees(ctx: Ctx): Promise<Employee[]>;
  createEmployee(ctx: Ctx, input: CreateEmployeeInput): Promise<Employee>;
  updateEmployee(ctx: Ctx, id: string, patch: UpdateEmployeeInput): Promise<Employee>;
  deactivateEmployee(ctx: Ctx, id: string, input: DeactivateEmployeeInput): Promise<Employee>;
  reactivateEmployee(ctx: Ctx, id: string): Promise<Employee>;
  getEmployeeSchedule(ctx: Ctx, id: string): Promise<ScheduleVersion | null>;
  setSchedule(ctx: Ctx, id: string, input: SetScheduleInput): Promise<ScheduleVersion>;

  // ---- Roster (admin) ----
  getRoster(ctx: Ctx, from: string, to: string): Promise<RosterResult>;
  saveRosterException(
    ctx: Ctx,
    employeeId: string,
    date: string,
    input: RosterExceptionInput
  ): Promise<void>;
  publishRoster(ctx: Ctx, input: PublishRosterInput): Promise<PublishRosterResult>;

  // ---- Today / employee ----
  getToday(ctx: Ctx): Promise<TodayResult>;
  getMyRoster(ctx: Ctx): Promise<RosterDayView[]>;
  getMyHistory(ctx: Ctx): Promise<HistoryDayView[]>;

  // ---- Evidence + punches ----
  captureEvidence(ctx: Ctx, input: CaptureEvidenceInput): Promise<CaptureEvidenceResult>;
  createPunch(ctx: Ctx, input: CreatePunchInput): Promise<PunchReceipt>;

  // ---- Leave (R8) ----
  markLeave(ctx: Ctx, shiftId: string): Promise<void>;
  undoLeave(ctx: Ctx, shiftId: string): Promise<void>;

  // ---- Attendance (admin) ----
  getTodayDashboard(ctx: Ctx): Promise<TodayDashboard>;
  getAttendance(ctx: Ctx, query: AttendanceQuery): Promise<AttendanceRow[]>;
  addAdjustment(ctx: Ctx, shiftId: string, input: AddAdjustmentInput): Promise<void>;
  requestEvidenceAccess(ctx: Ctx, evidenceId: string): Promise<EvidenceAccessResult>;
  getEvidenceByAccessToken(accessToken: string): Promise<EvidenceDetail>;

  // ---- Reports (R9) ----
  getMonthlyReport(ctx: Ctx, month: string, employeeId?: string): Promise<MonthlyReport>;
  exportMonthlyCsv(ctx: Ctx, month: string, kind: CsvKind, employeeId?: string): Promise<string>;

  // ---- Settings + audit ----
  getSettings(ctx: Ctx): Promise<CafeSettings>;
  updateSettings(ctx: Ctx, input: UpdateSettingsInput): Promise<CafeSettings>;
  getAuditLog(ctx: Ctx): Promise<AuditEntry[]>;
}
