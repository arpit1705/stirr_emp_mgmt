// Supabase-backed implementation of DataClient.
//
// Reads: plain table selects, scoped by row-level security (admins see their
//   café, employees only their own records), then shaped into view DTOs by the
//   pure builders in ../views.ts and ../../domain.
// Writes: always through SECURITY DEFINER database functions (supabase.rpc),
//   which check the caller's role, validate input and use the database clock.
//   That includes creating logins and resetting passwords. There is no backend
//   layer: the browser talks only to Supabase.
//
// The `ctx` argument from the DataClient interface is unused here: the
// supabase client carries the signed-in user's session itself.

import type { PostgrestError } from "@supabase/supabase-js";
import type { DataClient, Ctx } from "../DataClient";
import type { AuditEntry, Employee, Punch, ScheduleVersion, Session, Shift } from "../types";
import type {
  AddAdjustmentInput,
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
  SetScheduleInput,
  TodayDashboard,
  TodayResult,
  UpdateEmployeeInput,
  UpdateSettingsInput,
  VerificationOutcome,
} from "../dto";
import type { Cafe } from "../types";
import { forbidden, invalid, unauthorized } from "../errors";
import { supabase } from "../../supabase/client";
import { dbError } from "./errors";
import {
  iso,
  splitShifts,
  toAccount,
  toAudit,
  toCafe,
  toEmployee,
  toScheduleVersion,
  SHIFT_WITH_PUNCHES,
  EMPLOYEE_WITH_PERIODS,
  SCHEDULE_WITH_DAYS,
  type AccountRow,
  type AuditRow,
  type CafeRow,
  type EmployeeRow,
  type EvidenceRow,
  type ScheduleVersionRow,
  type ShiftRow,
} from "./mappers";
import {
  activeEmployeesInRange,
  buildAttendanceRow,
  buildDashboard,
  buildHistoryDay,
  buildMyRoster,
  buildReceipt,
  buildRoster,
  buildTodayShiftView,
  emptyShiftView,
  nextWorkingDate,
  openOvernightShift,
  plannedCellFor,
  shiftPunchesSorted,
} from "../views";
import { validateWeek } from "../../domain/schedule";
import { addDays, localDate, monthBounds } from "../../domain/time";
import { buildMonthlyReport } from "../../domain/report";
import { dailyCsv, monthlySummaryCsv } from "../../domain/csv";
import {
  dataUrlToBlob,
  sanitizeImage,
  serverNow,
  syncServerClock,
  MAX_EVIDENCE_BYTES,
} from "../../trustedOps";

const EVIDENCE_BUCKET = "evidence";
const SIGNED_URL_SECONDS = 300;
const PAGE_SIZE = 1000; // PostgREST's default max rows per request

// The client is untyped (no generated schema types), so query results are
// cast to the row shapes in ./mappers at this single boundary.
type Result = { data: unknown; error: PostgrestError | null };

/** Fetch every row of a query, paging past PostgREST's row cap. */
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<Result>): Promise<T[]> {
  const out: T[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const { data, error } = await page(start, start + PAGE_SIZE - 1);
    if (error) throw dbError(error);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) return out;
  }
}

/** Unwrap a single query result. */
function unwrap<T>({ data, error }: Result): T | null {
  if (error) throw dbError(error);
  return (data ?? null) as T | null;
}

interface ShiftQuery {
  from?: string;
  to?: string;
  employeeId?: string;
  publishedOnly?: boolean;
  withPunches?: boolean;
}

export class SupabaseDataClient implements DataClient {
  /** Evidence links are single-use; share one in-flight open per token. */
  private evidenceOpens = new Map<string, Promise<EvidenceDetail>>();

  // ---- plumbing ----

  private async rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw dbError(error);
    return data as T;
  }

  private async cafe(): Promise<Cafe> {
    const row = unwrap<CafeRow>(await supabase.from("cafes").select("*").maybeSingle());
    if (!row) throw unauthorized("SESSION_EXPIRED", "Please sign in again.");
    return toCafe(row);
  }

  private async authUserId(): Promise<string> {
    const { data } = await supabase.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw unauthorized("SESSION_EXPIRED", "Please sign in again.");
    return id;
  }

  /** The signed-in employee's record (forbidden for admins). */
  private async myEmployee(): Promise<Employee> {
    const uid = await this.authUserId();
    const row = unwrap<EmployeeRow>(
      await supabase
        .from("employees")
        .select(`${EMPLOYEE_WITH_PERIODS},accounts!employees_account_id_fkey!inner(auth_user_id)`)
        .eq("accounts.auth_user_id", uid)
        .maybeSingle()
    );
    if (!row) throw forbidden("EMPLOYEE_ONLY", "Employee access required.");
    return toEmployee(row);
  }

  private async employees(employeeId?: string): Promise<Employee[]> {
    const rows = await fetchAll<EmployeeRow>((from, to) => {
      let q = supabase.from("employees").select(EMPLOYEE_WITH_PERIODS);
      if (employeeId) q = q.eq("id", employeeId);
      return q.order("id").range(from, to);
    });
    return rows.map(toEmployee).sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  private async scheduleVersions(employeeId?: string): Promise<ScheduleVersion[]> {
    const rows = await fetchAll<ScheduleVersionRow>((from, to) => {
      let q = supabase.from("schedule_versions").select(SCHEDULE_WITH_DAYS);
      if (employeeId) q = q.eq("employee_id", employeeId);
      return q.order("id").range(from, to);
    });
    return rows.map(toScheduleVersion);
  }

  private async shifts(query: ShiftQuery): Promise<{ shifts: Shift[]; punches: Punch[] }> {
    const rows = await fetchAll<ShiftRow>((from, to) => {
      const columns: string = query.withPunches ? SHIFT_WITH_PUNCHES : "*";
      let q = supabase.from("shifts").select(columns);
      if (query.from) q = q.gte("work_date", query.from);
      if (query.to) q = q.lte("work_date", query.to);
      if (query.employeeId) q = q.eq("employee_id", query.employeeId);
      if (query.publishedOnly) q = q.eq("published", true);
      return q.order("work_date").order("id").range(from, to);
    });
    return splitShifts(rows);
  }

  // ---- auth ----

  async createSession(login: string, password: string): Promise<Session> {
    const email = await this.rpc<string>("app_login_email", { p_login: login });
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.session) {
      if (!error || error.status === 400) {
        throw unauthorized("BAD_CREDENTIALS", "Incorrect login or password.");
      }
      throw new Error(error.message);
    }
    return {
      token: data.session.access_token,
      userId: data.session.user.id,
      expiresAt: new Date((data.session.expires_at ?? 0) * 1000).toISOString(),
    };
  }

  async deleteSession(): Promise<void> {
    await supabase.auth.signOut();
  }

  async getMe(): Promise<MeResult> {
    const r = await this.rpc<{
      account: AccountRow;
      cafe: CafeRow;
      employee: EmployeeRow | null;
      server_time: string;
    }>("app_me");
    syncServerClock(r.server_time);
    const cafe = toCafe(r.cafe);
    const employee = r.employee ? toEmployee(r.employee) : null;
    return {
      account: toAccount(r.account, employee?.id),
      cafe,
      employee,
      role: r.account.role,
      permissions: {
        canAdministerCafe: r.account.role === "admin",
        locationRecordingEnabled: cafe.locationRecordingEnabled,
        requireSelfie: cafe.requireSelfie,
      },
    };
  }

  // ---- employees (admin) ----

  listEmployees(_ctx: Ctx): Promise<Employee[]> {
    return this.employees();
  }

  async createEmployee(_ctx: Ctx, input: CreateEmployeeInput): Promise<Employee> {
    const week = validateWeek(input.weekdays, true);
    const weekErrors = week.errors.filter((e) => !e.message.includes("confirm"));
    if (weekErrors.length) throw invalid("Please correct the highlighted fields.", weekErrors);
    const row = await this.rpc<EmployeeRow>("app_create_employee", {
      p_display_name: input.displayName,
      p_employee_code: input.employeeCode,
      p_login: input.login,
      p_password: input.password,
      p_joining_date: input.joiningDate || null,
      p_weekdays: week.normalized,
    });
    return toEmployee(row);
  }

  async updateEmployee(_ctx: Ctx, id: string, patch: UpdateEmployeeInput): Promise<Employee> {
    const row = await this.rpc<EmployeeRow>("app_update_employee", {
      p_id: id,
      p_display_name: patch.displayName ?? null,
      p_employee_code: patch.employeeCode ?? null,
      p_login: patch.login ?? null,
      p_password: patch.password || null,
    });
    return toEmployee(row);
  }

  async deactivateEmployee(_ctx: Ctx, id: string, input: DeactivateEmployeeInput): Promise<Employee> {
    const row = await this.rpc<EmployeeRow>("app_deactivate_employee", {
      p_id: id,
      p_confirm_name: input.confirmName,
      p_last_working_date: input.lastWorkingDate || null,
    });
    return toEmployee(row);
  }

  async reactivateEmployee(_ctx: Ctx, id: string): Promise<Employee> {
    return toEmployee(await this.rpc<EmployeeRow>("app_reactivate_employee", { p_id: id }));
  }

  async getEmployeeSchedule(_ctx: Ctx, id: string): Promise<ScheduleVersion | null> {
    const row = unwrap<ScheduleVersionRow>(
      await supabase
        .from("schedule_versions")
        .select(SCHEDULE_WITH_DAYS)
        .eq("employee_id", id)
        .order("effective_from", { ascending: false })
        .order("version", { ascending: false })
        .limit(1)
        .maybeSingle()
    );
    return row ? toScheduleVersion(row) : null;
  }

  async setSchedule(_ctx: Ctx, id: string, input: SetScheduleInput): Promise<ScheduleVersion> {
    const check = validateWeek(input.weekdays, true);
    const errs = check.errors.filter((e) => !e.message.includes("confirm"));
    if (errs.length) throw invalid("Please correct the schedule.", errs);
    const row = await this.rpc<ScheduleVersionRow>("app_set_schedule", {
      p_employee_id: id,
      p_effective_from: input.effectiveFrom,
      p_weekdays: check.normalized,
    });
    return toScheduleVersion(row);
  }

  // ---- roster (admin) ----

  async getRoster(_ctx: Ctx, from: string, to: string): Promise<RosterResult> {
    const [cafe, employees, scheduleVersions, { shifts }] = await Promise.all([
      this.cafe(),
      this.employees(),
      this.scheduleVersions(),
      this.shifts({ from, to }),
    ]);
    return buildRoster({
      from,
      to,
      timeZone: cafe.timeZone,
      nowIso: serverNow(),
      employees,
      scheduleVersions,
      shifts,
    });
  }

  async saveRosterException(
    _ctx: Ctx,
    employeeId: string,
    date: string,
    input: RosterExceptionInput
  ): Promise<void> {
    await this.rpc("app_save_roster_exception", {
      p_employee_id: employeeId,
      p_date: date,
      p_planned_day_type: input.plannedDayType,
      p_start_time: input.startTime ?? null,
      p_end_time: input.endTime ?? null,
      p_reason: input.reason,
    });
  }

  publishRoster(_ctx: Ctx, input: PublishRosterInput): Promise<PublishRosterResult> {
    return this.rpc<PublishRosterResult>("app_publish_roster", { p_from: input.from, p_to: input.to });
  }

  // ---- today / employee ----

  async getToday(): Promise<TodayResult> {
    const [cafe, employee] = await Promise.all([this.cafe(), this.myEmployee()]);
    const tz = cafe.timeZone;
    const nowI = serverNow();
    const today = localDate(nowI, tz);
    // Two days back covers an overnight shift that is still open.
    const [{ shifts, punches }, versions] = await Promise.all([
      this.shifts({ employeeId: employee.id, from: addDays(today, -2), to: today, publishedOnly: true, withPunches: true }),
      this.scheduleVersions(employee.id),
    ]);

    const base = {
      serverTime: nowI,
      cafeName: cafe.name,
      timeZone: tz,
      localDate: today,
      displayName: employee.displayName,
    };

    const shift =
      openOvernightShift(shifts, punches, employee.id, nowI) ??
      shifts.find((s) => s.workDate === today && s.published) ??
      null;

    if (!shift) {
      const planned = plannedCellFor(versions, employee.id, today);
      const message =
        planned.plannedDayType === "weeklyOff"
          ? `Weekly off. Next working day: ${nextWorkingDate(versions, employee.id, today) ?? "not scheduled"}.`
          : "No shift assigned. Contact your manager.";
      return { ...base, shift: emptyShiftView(message, planned.plannedDayType) };
    }
    return { ...base, shift: buildTodayShiftView(shift, shiftPunchesSorted(punches, shift.id), cafe, nowI) };
  }

  async getMyRoster(): Promise<RosterDayView[]> {
    const [cafe, employee] = await Promise.all([this.cafe(), this.myEmployee()]);
    const nowI = serverNow();
    const today = localDate(nowI, cafe.timeZone);
    const [{ shifts, punches }, versions] = await Promise.all([
      this.shifts({ employeeId: employee.id, from: today, to: addDays(today, 6), publishedOnly: true, withPunches: true }),
      this.scheduleVersions(employee.id),
    ]);
    return buildMyRoster({
      today,
      timeZone: cafe.timeZone,
      nowIso: nowI,
      employeeId: employee.id,
      scheduleVersions: versions,
      shifts,
      punches,
    });
  }

  async getMyHistory(): Promise<HistoryDayView[]> {
    const [cafe, employee] = await Promise.all([this.cafe(), this.myEmployee()]);
    const nowI = serverNow();
    const today = localDate(nowI, cafe.timeZone);
    const rows =
      unwrap<ShiftRow[]>(
        await supabase
          .from("shifts")
          .select(SHIFT_WITH_PUNCHES)
          .eq("employee_id", employee.id)
          .eq("published", true)
          .lte("work_date", today)
          .order("work_date", { ascending: false })
          .limit(60)
      ) ?? [];
    const { shifts, punches } = splitShifts(rows);
    return shifts.map((s) => buildHistoryDay(s, shiftPunchesSorted(punches, s.id), cafe.timeZone, nowI));
  }

  // ---- evidence + punches ----

  async captureEvidence(_ctx: Ctx, input: CaptureEvidenceInput): Promise<CaptureEvidenceResult> {
    const employee = await this.myEmployee();
    if (input.byteSize > MAX_EVIDENCE_BYTES) throw invalid("Image exceeds the 5 MB limit.");
    const clean = await sanitizeImage(input.dataUrl);
    const path = `${employee.id}/${input.shiftId}/${crypto.randomUUID()}.jpg`;
    const { error } = await supabase.storage
      .from(EVIDENCE_BUCKET)
      .upload(path, dataUrlToBlob(clean.dataUrl), { contentType: clean.mimeType, upsert: false });
    if (error) throw new Error(`Couldn't upload the photo: ${error.message}`);
    const r = await this.rpc<{ evidence_token: string; expires_at: string }>("app_capture_evidence", {
      p_shift_id: input.shiftId,
      p_storage_path: path,
    });
    return { evidenceToken: r.evidence_token, expiresAt: iso(r.expires_at) };
  }

  async createPunch(_ctx: Ctx, input: CreatePunchInput): Promise<PunchReceipt> {
    const r = await this.rpc<{ punch_id: string }>("app_create_punch", {
      p_shift_id: input.shiftId,
      p_direction: input.direction,
      p_idempotency_key: input.idempotencyKey,
      p_evidence_token: input.evidenceToken ?? null,
      p_latitude: input.position?.latitude ?? null,
      p_longitude: input.position?.longitude ?? null,
      p_accuracy: input.position?.accuracy ?? null,
      p_location_capture_time: input.position?.captureTime ?? null,
      p_location_unavailable: Boolean(input.locationUnavailable),
    });
    const [cafe, row] = await Promise.all([
      this.cafe(),
      supabase.from("shifts").select(SHIFT_WITH_PUNCHES).eq("id", input.shiftId).single().then(unwrap<ShiftRow>),
    ]);
    const { shifts, punches } = splitShifts(row ? [row] : []);
    const punch = punches.find((p) => p.id === r.punch_id);
    if (!shifts[0] || !punch) {
      throw new Error("Your punch was saved, but the receipt couldn't be loaded. Refresh to see it.");
    }
    return buildReceipt(punch, shifts[0], shiftPunchesSorted(punches, shifts[0].id), cafe.timeZone, serverNow());
  }

  // ---- leave ----

  async markLeave(_ctx: Ctx, shiftId: string): Promise<void> {
    await this.rpc("app_mark_leave", { p_shift_id: shiftId });
  }

  async undoLeave(_ctx: Ctx, shiftId: string): Promise<void> {
    await this.rpc("app_undo_leave", { p_shift_id: shiftId });
  }

  // ---- attendance (admin) ----

  async getTodayDashboard(): Promise<TodayDashboard> {
    const cafe = await this.cafe();
    const nowI = serverNow();
    const today = localDate(nowI, cafe.timeZone);
    const [employees, { shifts, punches }] = await Promise.all([
      this.employees(),
      this.shifts({ from: today, to: today, publishedOnly: true, withPunches: true }),
    ]);
    const rows: AttendanceRow[] = [];
    for (const emp of activeEmployeesInRange(employees, today, today)) {
      const shift = shifts.find((s) => s.employeeId === emp.id && s.workDate === today);
      if (shift) rows.push(buildAttendanceRow(shift, emp, shiftPunchesSorted(punches, shift.id), cafe.timeZone, nowI));
    }
    return buildDashboard(today, rows);
  }

  async getAttendance(_ctx: Ctx, query: AttendanceQuery): Promise<AttendanceRow[]> {
    const [cafe, employees, { shifts, punches }] = await Promise.all([
      this.cafe(),
      this.employees(query.employeeId),
      this.shifts({
        from: query.from,
        to: query.to,
        employeeId: query.employeeId,
        publishedOnly: true,
        withPunches: true,
      }),
    ]);
    const nowI = serverNow();
    const byId = new Map(employees.map((e) => [e.id, e]));
    const rows: AttendanceRow[] = [];
    for (const shift of shifts) {
      const emp = byId.get(shift.employeeId);
      if (!emp) continue;
      const row = buildAttendanceRow(shift, emp, shiftPunchesSorted(punches, shift.id), cafe.timeZone, nowI);
      if (!query.status || row.status === query.status) rows.push(row);
    }
    return rows.sort((a, b) => a.date.localeCompare(b.date) || a.displayName.localeCompare(b.displayName));
  }

  async addAdjustment(_ctx: Ctx, shiftId: string, input: AddAdjustmentInput): Promise<void> {
    await this.rpc("app_add_adjustment", {
      p_shift_id: shiftId,
      p_reason: input.reason,
      p_changes: input.changes,
    });
  }

  async requestEvidenceAccess(_ctx: Ctx, evidenceId: string): Promise<EvidenceAccessResult> {
    const r = await this.rpc<{ access_token: string; expires_at: string }>("app_request_evidence_access", {
      p_evidence_id: evidenceId,
    });
    return { accessToken: r.access_token, expiresAt: iso(r.expires_at) };
  }

  getEvidenceByAccessToken(accessToken: string): Promise<EvidenceDetail> {
    let pending = this.evidenceOpens.get(accessToken);
    if (!pending) {
      pending = this.openEvidence(accessToken);
      this.evidenceOpens.set(accessToken, pending);
    }
    return pending;
  }

  private async openEvidence(accessToken: string): Promise<EvidenceDetail> {
    const r = await this.rpc<{
      evidence: EvidenceRow;
      time_zone: string;
      punch: {
        verification_outcome: VerificationOutcome;
        server_time: string;
        latitude: number | null;
        longitude: number | null;
        accuracy: number | null;
        location_capture_time: string | null;
      } | null;
    }>("app_open_evidence", { p_access_token: accessToken });

    const { data, error } = await supabase.storage
      .from(r.evidence.bucket || EVIDENCE_BUCKET)
      .createSignedUrl(r.evidence.object_key, SIGNED_URL_SECONDS);
    if (error || !data) throw new Error(`Couldn't load the photo: ${error?.message ?? "unknown error"}`);

    const punch = r.punch;
    return {
      evidence: {
        id: r.evidence.id,
        cafeId: r.evidence.cafe_id,
        employeeId: r.evidence.employee_id,
        shiftId: r.evidence.shift_id,
        url: data.signedUrl,
        mimeType: r.evidence.mime_type,
        byteSize: r.evidence.byte_size,
        createdAt: iso(r.evidence.created_at),
      },
      verification: punch?.verification_outcome ?? "no-evidence",
      serverTime: iso(punch?.server_time ?? r.evidence.created_at),
      timeZone: r.time_zone,
      location: {
        recordingOff: punch?.verification_outcome === "location-off",
        available: punch?.latitude != null && punch?.longitude != null,
        latitude: punch?.latitude ?? null,
        longitude: punch?.longitude ?? null,
        accuracy: punch?.accuracy ?? null,
        captureTime: iso(punch?.location_capture_time ?? null),
      },
    };
  }

  // ---- reports ----

  async getMonthlyReport(_ctx: Ctx, month: string, employeeId?: string): Promise<MonthlyReport> {
    const { from, to } = monthBounds(month);
    const [cafe, employees, { shifts, punches }] = await Promise.all([
      this.cafe(),
      this.employees(employeeId),
      this.shifts({ from, to, employeeId, publishedOnly: true, withPunches: true }),
    ]);
    return buildMonthlyReport({
      month,
      from,
      to,
      timeZone: cafe.timeZone,
      nowIso: serverNow(),
      employees: activeEmployeesInRange(employees, from, to),
      shifts,
      punches,
    });
  }

  async exportMonthlyCsv(ctx: Ctx, month: string, kind: CsvKind, employeeId?: string): Promise<string> {
    // Audit first so an export is never produced without a record of it.
    await this.rpc("app_log_report_export", { p_month: month, p_kind: kind });
    const report = await this.getMonthlyReport(ctx, month, employeeId);
    return kind === "summary" ? monthlySummaryCsv(report) : dailyCsv(report);
  }

  // ---- settings + audit ----

  async getSettings(): Promise<CafeSettings> {
    return toSettings(await this.cafe());
  }

  async updateSettings(_ctx: Ctx, input: UpdateSettingsInput): Promise<CafeSettings> {
    const row = await this.rpc<CafeRow>("app_update_settings", {
      p_name: input.name ?? null,
      p_time_zone: input.timeZone ?? null,
      p_location_recording_enabled: input.locationRecordingEnabled ?? null,
      p_require_selfie: input.requireSelfie ?? null,
    });
    return toSettings(toCafe(row));
  }

  async getAuditLog(): Promise<AuditEntry[]> {
    const rows =
      unwrap<AuditRow[]>(
        await supabase.from("audit_entries").select("*").order("created_at", { ascending: false }).limit(200)
      ) ?? [];
    return rows.map(toAudit);
  }
}

function toSettings(cafe: Cafe): CafeSettings {
  return {
    name: cafe.name,
    timeZone: cafe.timeZone,
    locationRecordingEnabled: cafe.locationRecordingEnabled,
    requireSelfie: cafe.requireSelfie,
    policyVersion: cafe.policyVersion,
  };
}
