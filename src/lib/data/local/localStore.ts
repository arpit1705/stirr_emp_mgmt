// Local IndexedDB-backed implementation of DataClient. This is the ONLY place
// a Supabase client would replace. The entire database lives in memory and is
// flushed to IndexedDB after each mutation. Mutations are serialized through a
// simple queue to emulate record locking / atomic commits.

import { v4 as uuid } from "uuid";
import type { DataClient, Ctx } from "../DataClient";
import type {
  Account,
  AuditAction,
  AuditEntry,
  Cafe,
  Database,
  Employee,
  Punch,
  Session,
  Shift,
  ScheduleVersion as ScheduleVersionT,
  Weekday,
} from "../types";
import {
  conflict,
  forbidden,
  invalid,
  notFound,
  unauthorized,
  type FieldError,
} from "../errors";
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
  RosterCell,
  RosterDayView,
  RosterExceptionInput,
  RosterResult,
  RosterRow,
  SetScheduleInput,
  TodayDashboard,
  TodayResult,
  TodayShiftView,
  UpdateEmployeeInput,
  UpdateSettingsInput,
} from "../dto";
import type { Evidence } from "../types";
import { buildSeed } from "./seed";
import { isHardcodedAdmin } from "../../authConfig";
import { loadDatabase, saveDatabase } from "./persistence";
import {
  hashPassword,
  newToken,
  sanitizeImage,
  serverNow,
  verifyPassword,
  MAX_EVIDENCE_BYTES,
} from "../../trustedOps";
import {
  addDays,
  dateRange,
  elapsedMinutes,
  formatLocalTime,
  isValidTime,
  localDate,
  localTimeToInstant,
  monthBounds,
  todayLocalDate,
  toLocalIso,
  weekdayOf,
} from "../../domain/time";
import { validateWeek, planForWeekday } from "../../domain/schedule";
import {
  checkPunchInWindow,
  checkPunchOutWindow,
} from "../../domain/punchRules";
import { deriveDayStatus, STATUS_LABELS } from "../../domain/status";
import { leaveEligibility } from "../../domain/leaveRules";
import { buildMonthlyReport, effectivePunches } from "../../domain/report";
import { monthlySummaryCsv, dailyCsv } from "../../domain/csv";

const SESSION_TTL_HOURS = 12;
const EVIDENCE_TOKEN_TTL_MINUTES = 10;
const EVIDENCE_ACCESS_TTL_MINUTES = 5;

export class LocalDataClient implements DataClient {
  private db!: Database;
  private ready: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();

  constructor() {
    this.ready = this.init();
  }

  private async init(): Promise<void> {
    const existing = await loadDatabase();
    if (existing) {
      this.db = existing;
    } else {
      this.db = buildSeed();
      await saveDatabase(this.db);
    }
  }

  /** Serialize a mutation and persist afterwards (emulates a locked txn). */
  private run<T>(fn: () => T | Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      await this.ready;
      const out = await fn();
      await saveDatabase(this.db);
      return out;
    });
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async read<T>(fn: () => T | Promise<T>): Promise<T> {
    await this.ready;
    return fn();
  }

  // ---- auth helpers ----

  private resolveSession(ctx: Ctx): Session {
    const s = this.db.sessions.find((x) => x.token === ctx.token);
    if (!s) throw unauthorized("SESSION_EXPIRED", "Please sign in again.");
    if (new Date(s.expiresAt).getTime() < Date.now()) {
      throw unauthorized("SESSION_EXPIRED", "Your session has expired.");
    }
    return s;
  }

  private cafe(): Cafe {
    return this.db.cafes[0];
  }

  private requireAdmin(ctx: Ctx): Session {
    const s = this.resolveSession(ctx);
    if (s.role !== "admin") throw forbidden("ADMIN_ONLY", "Admin access required.");
    return s;
  }

  private requireEmployee(ctx: Ctx): { session: Session; employee: Employee } {
    const s = this.resolveSession(ctx);
    const account = this.db.accounts.find((a) => a.id === s.accountId);
    const employee = this.db.employees.find((e) => e.accountId === account?.id);
    if (!employee) throw forbidden("EMPLOYEE_ONLY", "Employee access required.");
    return { session: s, employee };
  }

  private audit(action: AuditAction, actor: string, target: string | null, detail: string): void {
    const entry: AuditEntry = {
      id: uuid(),
      cafeId: this.cafe().id,
      action,
      actor,
      target,
      detail,
      createdAt: serverNow(),
    };
    this.db.auditEntries.push(entry);
  }

  private makeSession(account: Account): Session {
    const now = Date.now();
    const session: Session = {
      token: newToken(),
      accountId: account.id,
      cafeId: account.cafeId,
      role: account.role,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + SESSION_TTL_HOURS * 3600_000).toISOString(),
    };
    this.db.sessions.push(session);
    return session;
  }

  // ---- bootstrap / auth / setup ----

  getPendingAdminSetup(): Promise<string | null> {
    return this.read(() => {
      const cafe = this.cafe();
      if (cafe.setupComplete) return null;
      const t = this.db.activationTokens.find(
        (x) => x.purpose === "admin-setup" && !x.used
      );
      return t ? t.token : null;
    });
  }

  getActivation(token: string): Promise<ActivationInfo> {
    return this.read(() => {
      const t = this.db.activationTokens.find((x) => x.token === token);
      if (!t) throw notFound("TOKEN_INVALID", "This link is invalid.");
      if (t.purpose === "admin-setup") {
        return { token, purpose: t.purpose, cafeName: this.cafe().name, used: t.used };
      }
      const emp = this.db.employees.find((e) => e.id === t.employeeId);
      const acct = this.db.accounts.find((a) => a.id === t.accountId);
      return {
        token,
        purpose: t.purpose,
        displayName: emp?.displayName,
        login: acct?.login,
        used: t.used,
      };
    });
  }

  completeAdminSetup(token: string, input: AdminSetupInput): Promise<Session> {
    return this.run(() => {
      const t = this.db.activationTokens.find((x) => x.token === token);
      if (!t || t.purpose !== "admin-setup") throw notFound("TOKEN_INVALID", "Invalid setup link.");
      if (t.used) throw conflict("TOKEN_USED", "This setup link has already been used.");

      const errors: FieldError[] = [];
      if (!input.cafeName.trim()) errors.push({ field: "cafeName", message: "Café name is required." });
      if (!input.timeZone.trim()) errors.push({ field: "timeZone", message: "Time zone is required." });
      if (!input.adminDisplayName.trim())
        errors.push({ field: "adminDisplayName", message: "Your name is required." });
      if (!input.adminLogin.trim())
        errors.push({ field: "adminLogin", message: "A login identifier is required." });
      if (input.password.length < 6)
        errors.push({ field: "password", message: "Password must be at least 6 characters." });
      if (errors.length) throw invalid("Please correct the highlighted fields.", errors);

      const cafe = this.cafe();
      cafe.name = input.cafeName.trim();
      cafe.timeZone = input.timeZone.trim();
      cafe.locationRecordingEnabled = input.recordLocation;
      cafe.policyVersion += 1;
      cafe.setupComplete = true;

      const admin = this.db.accounts.find((a) => a.id === t.accountId)!;
      admin.login = input.adminLogin.trim();
      admin.displayName = input.adminDisplayName.trim();
      admin.passwordHash = hashPassword(input.password);
      admin.loginDisabled = false;

      // Store the chosen selfie policy on the cafe's policy version marker.
      (cafe as Cafe & { requireSelfie?: boolean }).requireSelfie = input.requireSelfie;
      t.used = true;

      this.audit("setting-change", admin.id, cafe.id, "First admin completed café setup.");
      return this.makeSession(admin);
    });
  }

  activateEmployee(token: string, password: string): Promise<Session> {
    return this.run(() => {
      const t = this.db.activationTokens.find((x) => x.token === token);
      if (!t || t.purpose !== "employee-activation")
        throw notFound("TOKEN_INVALID", "Invalid activation link.");
      if (t.used) throw conflict("TOKEN_USED", "This activation link has already been used.");
      if (password.length < 6)
        throw invalid("Password must be at least 6 characters.", [
          { field: "password", message: "Password must be at least 6 characters." },
        ]);
      const account = this.db.accounts.find((a) => a.id === t.accountId)!;
      const employee = this.db.employees.find((e) => e.id === t.employeeId)!;
      account.passwordHash = hashPassword(password);
      account.loginDisabled = false;
      employee.invitationState = "active";
      t.used = true;
      return this.makeSession(account);
    });
  }

  createSession(login: string, password: string): Promise<Session> {
    return this.run(() => {
      // Admin credentials are hardcoded; the admin account record is used only
      // to anchor the session and audit trail.
      if (isHardcodedAdmin(login, password)) {
        const admin = this.db.accounts.find(
          (a) => a.cafeId === this.cafe().id && a.role === "admin"
        );
        if (!admin) throw unauthorized("NO_ADMIN", "No admin account is configured.");
        return this.makeSession(admin);
      }
      // Employees authenticate against the user id + password stored by the admin.
      const account = this.db.accounts.find(
        (a) =>
          a.cafeId === this.cafe().id &&
          a.role === "employee" &&
          a.login.toLowerCase() === login.trim().toLowerCase()
      );
      if (!account || account.loginDisabled || !verifyPassword(password, account.passwordHash)) {
        throw unauthorized("BAD_CREDENTIALS", "Incorrect login or password.");
      }
      return this.makeSession(account);
    });
  }

  deleteSession(ctx: Ctx): Promise<void> {
    return this.run(() => {
      this.db.sessions = this.db.sessions.filter((s) => s.token !== ctx.token);
    });
  }

  getMe(ctx: Ctx): Promise<MeResult> {
    return this.read(() => {
      const s = this.resolveSession(ctx);
      const account = this.db.accounts.find((a) => a.id === s.accountId)!;
      const cafe = this.cafe();
      const employee = this.db.employees.find((e) => e.accountId === account.id) ?? null;
      return {
        account,
        cafe,
        employee,
        role: s.role,
        permissions: {
          canAdministerCafe: s.role === "admin",
          locationRecordingEnabled: cafe.locationRecordingEnabled,
          requireSelfie: this.requireSelfie(),
        },
      };
    });
  }

  private requireSelfie(): boolean {
    const cafe = this.cafe() as Cafe & { requireSelfie?: boolean };
    return cafe.requireSelfie !== false;
  }

  // ---- employees ----

  listEmployees(ctx: Ctx): Promise<Employee[]> {
    return this.read(() => {
      this.requireAdmin(ctx);
      return this.db.employees
        .filter((e) => e.cafeId === this.cafe().id)
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
    });
  }

  createEmployee(ctx: Ctx, input: CreateEmployeeInput): Promise<Employee> {
    return this.run(() => {
      this.requireAdmin(ctx);
      const errors: FieldError[] = [];
      if (!input.displayName.trim()) errors.push({ field: "displayName", message: "Name is required." });
      if (!input.employeeCode.trim())
        errors.push({ field: "employeeCode", message: "Staff code is required." });
      if (!input.login.trim()) errors.push({ field: "login", message: "Login identifier is required." });
      if (!input.password || input.password.length < 6)
        errors.push({ field: "password", message: "Password must be at least 6 characters." });
      if (!input.joiningDate) errors.push({ field: "joiningDate", message: "Joining date is required." });

      const cafeId = this.cafe().id;
      if (
        input.employeeCode.trim() &&
        this.db.employees.some(
          (e) => e.cafeId === cafeId && e.employeeCode.toLowerCase() === input.employeeCode.trim().toLowerCase()
        )
      ) {
        errors.push({ field: "employeeCode", message: "This staff code is already in use." });
      }
      if (
        input.login.trim() &&
        this.db.accounts.some(
          (a) => a.cafeId === cafeId && a.login.toLowerCase() === input.login.trim().toLowerCase()
        )
      ) {
        errors.push({ field: "login", message: "This login identifier is already in use." });
      }
      const weekCheck = validateWeek(input.weekdays, true);
      errors.push(...weekCheck.errors.filter((e) => !e.message.includes("confirm")));
      if (errors.length) throw invalid("Please correct the highlighted fields.", errors);

      const accountId = uuid();
      const employeeId = uuid();
      const account: Account = {
        id: accountId,
        cafeId,
        role: "employee",
        login: input.login.trim(),
        displayName: input.displayName.trim(),
        employeeId,
        passwordHash: hashPassword(input.password),
        loginDisabled: false,
      };
      const employee: Employee = {
        id: employeeId,
        cafeId,
        accountId,
        displayName: input.displayName.trim(),
        employeeCode: input.employeeCode.trim(),
        login: input.login.trim(),
        joiningDate: input.joiningDate,
        invitationState: "active",
        activePeriods: [{ from: input.joiningDate, to: null }],
        createdAt: serverNow(),
      };
      const schedule: ScheduleVersionT = {
        id: uuid(),
        cafeId,
        employeeId,
        effectiveFrom: input.joiningDate,
        effectiveTo: null,
        weekdays: weekCheck.normalized,
        version: 1,
        createdAt: serverNow(),
      };
      this.db.accounts.push(account);
      this.db.employees.push(employee);
      this.db.scheduleVersions.push(schedule);

      this.audit("employee-create", this.resolveSession(ctx).accountId, employeeId, `Created employee ${employee.displayName} with login ${account.login}.`);
      return employee;
    });
  }

  updateEmployee(ctx: Ctx, id: string, patch: UpdateEmployeeInput): Promise<Employee> {
    return this.run(() => {
      this.requireAdmin(ctx);
      const emp = this.db.employees.find((e) => e.id === id && e.cafeId === this.cafe().id);
      if (!emp) throw notFound();
      const account = this.db.accounts.find((a) => a.id === emp.accountId)!;
      const errors: FieldError[] = [];
      if (patch.employeeCode !== undefined) {
        const code = patch.employeeCode.trim();
        if (!code) errors.push({ field: "employeeCode", message: "Staff code is required." });
        else if (
          this.db.employees.some(
            (e) => e.id !== id && e.cafeId === emp.cafeId && e.employeeCode.toLowerCase() === code.toLowerCase()
          )
        )
          errors.push({ field: "employeeCode", message: "This staff code is already in use." });
      }
      if (patch.login !== undefined) {
        const login = patch.login.trim();
        if (!login) errors.push({ field: "login", message: "Login identifier is required." });
        else if (
          this.db.accounts.some(
            (a) => a.id !== account.id && a.cafeId === emp.cafeId && a.login.toLowerCase() === login.toLowerCase()
          )
        )
          errors.push({ field: "login", message: "This login identifier is already in use." });
      }
      if (patch.displayName !== undefined && !patch.displayName.trim())
        errors.push({ field: "displayName", message: "Name is required." });
      if (patch.password !== undefined && patch.password !== "" && patch.password.length < 6)
        errors.push({ field: "password", message: "Password must be at least 6 characters." });
      if (errors.length) throw invalid("Please correct the highlighted fields.", errors);

      if (patch.displayName !== undefined) {
        emp.displayName = patch.displayName.trim();
        account.displayName = patch.displayName.trim();
      }
      if (patch.employeeCode !== undefined) emp.employeeCode = patch.employeeCode.trim();
      if (patch.login !== undefined) {
        emp.login = patch.login.trim();
        account.login = patch.login.trim();
      }
      let passwordChanged = false;
      if (patch.password !== undefined && patch.password !== "") {
        account.passwordHash = hashPassword(patch.password);
        passwordChanged = true;
      }
      this.audit(
        "employee-update",
        this.resolveSession(ctx).accountId,
        id,
        `Updated employee ${emp.displayName}${passwordChanged ? " (password reset)" : ""}.`
      );
      return emp;
    });
  }

  deactivateEmployee(ctx: Ctx, id: string, input: DeactivateEmployeeInput): Promise<Employee> {
    return this.run(() => {
      this.requireAdmin(ctx);
      const emp = this.db.employees.find((e) => e.id === id && e.cafeId === this.cafe().id);
      if (!emp) throw notFound();
      if (input.confirmName.trim() !== emp.displayName)
        throw invalid("The confirmation name does not match.", [
          { field: "confirmName", message: "Type the employee's name exactly to confirm." },
        ]);
      const current = emp.activePeriods[emp.activePeriods.length - 1];
      if (current && current.to === null) current.to = input.lastWorkingDate;
      emp.invitationState = "deactivated";
      const account = this.db.accounts.find((a) => a.id === emp.accountId)!;
      account.loginDisabled = true;
      // Revoke sessions.
      this.db.sessions = this.db.sessions.filter((s) => s.accountId !== account.id);
      // Remove later scheduled shifts that have not started.
      const nowI = serverNow();
      this.db.shifts = this.db.shifts.filter((s) => {
        if (s.employeeId !== id) return true;
        if (s.workDate <= input.lastWorkingDate) return true;
        const started = s.expectedStart ? s.expectedStart <= nowI : false;
        return started; // keep started shifts, drop future ones
      });
      this.audit("employee-deactivate", this.resolveSession(ctx).accountId, id, `Deactivated ${emp.displayName} as of ${input.lastWorkingDate}.`);
      return emp;
    });
  }

  reactivateEmployee(ctx: Ctx, id: string): Promise<Employee> {
    return this.run(() => {
      this.requireAdmin(ctx);
      const emp = this.db.employees.find((e) => e.id === id && e.cafeId === this.cafe().id);
      if (!emp) throw notFound();
      const today = todayLocalDate(this.cafe().timeZone);
      emp.activePeriods.push({ from: today, to: null });
      emp.invitationState = "active";
      const account = this.db.accounts.find((a) => a.id === emp.accountId)!;
      // Keep the existing user id/password; re-enable login. The admin can
      // reset the password from the employee form if needed.
      account.loginDisabled = false;
      this.audit("employee-reactivate", this.resolveSession(ctx).accountId, id, `Reactivated ${emp.displayName}.`);
      return emp;
    });
  }

  getEmployeeSchedule(ctx: Ctx, id: string): Promise<ScheduleVersionT | null> {
    return this.read(() => {
      this.requireAdmin(ctx);
      return this.latestSchedule(id);
    });
  }

  private latestSchedule(employeeId: string, onDate?: string): ScheduleVersionT | null {
    const versions = this.db.scheduleVersions
      .filter((v) => v.employeeId === employeeId)
      .filter((v) => (onDate ? v.effectiveFrom <= onDate && (!v.effectiveTo || v.effectiveTo >= onDate) : true))
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.version - a.version);
    return versions[0] ?? null;
  }

  setSchedule(ctx: Ctx, id: string, input: SetScheduleInput): Promise<ScheduleVersionT> {
    return this.run(() => {
      this.requireAdmin(ctx);
      const emp = this.db.employees.find((e) => e.id === id && e.cafeId === this.cafe().id);
      if (!emp) throw notFound();
      const check = validateWeek(input.weekdays, true);
      const errs = check.errors.filter((e) => !e.message.includes("confirm"));
      if (errs.length) throw invalid("Please correct the schedule.", errs);

      // Close the previous open version the day before the new effective date.
      const prev = this.latestSchedule(id);
      if (prev && prev.effectiveTo === null) {
        prev.effectiveTo = addDays(input.effectiveFrom, -1);
      }
      const version: ScheduleVersionT = {
        id: uuid(),
        cafeId: this.cafe().id,
        employeeId: id,
        effectiveFrom: input.effectiveFrom,
        effectiveTo: null,
        weekdays: check.normalized,
        version: (prev?.version ?? 0) + 1,
        createdAt: serverNow(),
      };
      this.db.scheduleVersions.push(version);
      this.audit("employee-update", this.resolveSession(ctx).accountId, id, `Updated schedule for ${emp.displayName}.`);
      return version;
    });
  }

  // ---- roster ----

  private activeEmployeesInRange(from: string, to: string): Employee[] {
    return this.db.employees.filter(
      (e) =>
        e.cafeId === this.cafe().id &&
        e.activePeriods.some((p) => p.from <= to && (!p.to || p.to >= from))
    );
  }

  private plannedCellFor(employeeId: string, date: string): {
    plannedDayType: "working" | "weeklyOff" | "unscheduled";
    startTime?: string;
    endTime?: string;
    overnight?: boolean;
  } {
    const sched = this.latestSchedule(employeeId, date);
    if (!sched) return { plannedDayType: "unscheduled" };
    const plan = planForWeekday(sched.weekdays, weekdayOf(date) as Weekday);
    if (!plan) return { plannedDayType: "unscheduled" };
    if (plan.weeklyOff) return { plannedDayType: "weeklyOff" };
    return {
      plannedDayType: "working",
      startTime: plan.startTime,
      endTime: plan.endTime,
      overnight: plan.overnight,
    };
  }

  getRoster(ctx: Ctx, from: string, to: string): Promise<RosterResult> {
    return this.read(() => {
      this.requireAdmin(ctx);
      const dates = dateRange(from, to);
      const tz = this.cafe().timeZone;
      const nowI = serverNow();
      const rows: RosterRow[] = this.activeEmployeesInRange(from, to).map((emp) => {
        const cells: RosterCell[] = dates.map((date) => {
          const shift = this.db.shifts.find((s) => s.employeeId === emp.id && s.workDate === date);
          if (shift) {
            return {
              date,
              weekday: weekdayOf(date),
              plannedDayType: shift.plannedDayType,
              startTime: shift.expectedStart ? formatLocalTime(shift.expectedStart, tz) : undefined,
              endTime: shift.expectedEnd ? formatLocalTime(shift.expectedEnd, tz) : undefined,
              overnight: shift.overnight,
              isOverride: shift.overrideReason != null,
              published: shift.published,
              shiftId: shift.id,
              started: shift.expectedStart ? shift.expectedStart <= nowI : false,
            };
          }
          const planned = this.plannedCellFor(emp.id, date);
          return {
            date,
            weekday: weekdayOf(date),
            plannedDayType: planned.plannedDayType,
            startTime: planned.startTime,
            endTime: planned.endTime,
            overnight: planned.overnight,
            isOverride: false,
            published: false,
            started: false,
          };
        });
        return {
          employeeId: emp.id,
          displayName: emp.displayName,
          employeeCode: emp.employeeCode,
          cells,
        };
      });
      return { from, to, dates, rows };
    });
  }

  saveRosterException(
    ctx: Ctx,
    employeeId: string,
    date: string,
    input: RosterExceptionInput
  ): Promise<void> {
    return this.run(() => {
      this.requireAdmin(ctx);
      const emp = this.db.employees.find((e) => e.id === employeeId);
      if (!emp) throw notFound();
      const tz = this.cafe().timeZone;
      let overnight = false;
      let expectedStart: string | null = null;
      let expectedEnd: string | null = null;
      if (input.plannedDayType === "working") {
        if (!input.startTime || !input.endTime || !isValidTime(input.startTime) || !isValidTime(input.endTime))
          throw invalid("Valid start and end times are required.");
        if (input.startTime === input.endTime) throw invalid("Start and end times cannot be equal.");
        overnight = input.endTime <= input.startTime;
        expectedStart = localTimeToInstant(date, input.startTime, tz);
        expectedEnd = localTimeToInstant(date, input.endTime, tz, overnight);
      }
      const existing = this.db.shifts.find((s) => s.employeeId === employeeId && s.workDate === date);
      const nowI = serverNow();
      if (existing && existing.expectedStart && existing.expectedStart <= nowI) {
        throw conflict("SHIFT_STARTED", "This shift has already started and is frozen.");
      }
      if (existing) {
        existing.plannedDayType = input.plannedDayType;
        existing.expectedStart = expectedStart;
        existing.expectedEnd = expectedEnd;
        existing.overnight = overnight;
        existing.overrideReason = input.reason;
        existing.published = false;
      } else {
        this.db.shifts.push({
          id: uuid(),
          cafeId: this.cafe().id,
          employeeId,
          workDate: date,
          plannedDayType: input.plannedDayType,
          expectedStart,
          expectedEnd,
          overnight,
          scheduleVersionId: null,
          overrideReason: input.reason,
          published: false,
          leaveMarkedAt: null,
          leaveMarkedBy: null,
          createdAt: nowI,
        });
      }
    });
  }

  publishRoster(ctx: Ctx, input: PublishRosterInput): Promise<PublishRosterResult> {
    return this.run(() => {
      this.requireAdmin(ctx);
      const tz = this.cafe().timeZone;
      const nowI = serverNow();
      const dates = dateRange(input.from, input.to);
      const result: PublishRosterResult = {
        affected: 0,
        created: 0,
        updated: 0,
        skippedFrozen: 0,
        errors: [],
      };
      for (const emp of this.activeEmployeesInRange(input.from, input.to)) {
        for (const date of dates) {
          const active = emp.activePeriods.some((p) => p.from <= date && (!p.to || p.to >= date));
          if (!active) continue;
          const existing = this.db.shifts.find((s) => s.employeeId === emp.id && s.workDate === date);
          // Determine effective plan: override shift wins over recurring rule.
          let plannedDayType: "working" | "weeklyOff" | "unscheduled";
          let expectedStart: string | null = null;
          let expectedEnd: string | null = null;
          let overnight = false;
          let scheduleVersionId: string | null = null;
          let overrideReason: string | null = null;

          if (existing && existing.overrideReason != null) {
            plannedDayType = existing.plannedDayType as typeof plannedDayType;
            expectedStart = existing.expectedStart;
            expectedEnd = existing.expectedEnd;
            overnight = existing.overnight;
            overrideReason = existing.overrideReason;
          } else {
            const sched = this.latestSchedule(emp.id, date);
            const planned = this.plannedCellFor(emp.id, date);
            plannedDayType = planned.plannedDayType;
            scheduleVersionId = sched?.id ?? null;
            if (planned.plannedDayType === "working" && planned.startTime && planned.endTime) {
              overnight = planned.overnight ?? false;
              expectedStart = localTimeToInstant(date, planned.startTime, tz);
              expectedEnd = localTimeToInstant(date, planned.endTime, tz, overnight);
            }
          }

          if (plannedDayType === "unscheduled") {
            // Never turn missing configuration into an absence; no shift row.
            continue;
          }

          if (existing) {
            const started = existing.expectedStart ? existing.expectedStart <= nowI : false;
            if (started) {
              result.skippedFrozen += 1;
              continue;
            }
            existing.plannedDayType = plannedDayType;
            existing.expectedStart = expectedStart;
            existing.expectedEnd = expectedEnd;
            existing.overnight = overnight;
            existing.scheduleVersionId = scheduleVersionId;
            existing.overrideReason = overrideReason;
            existing.published = true;
            result.updated += 1;
          } else {
            this.db.shifts.push({
              id: uuid(),
              cafeId: this.cafe().id,
              employeeId: emp.id,
              workDate: date,
              plannedDayType,
              expectedStart,
              expectedEnd,
              overnight,
              scheduleVersionId,
              overrideReason,
              published: true,
              leaveMarkedAt: null,
              leaveMarkedBy: null,
              createdAt: nowI,
            });
            result.created += 1;
          }
          result.affected += 1;
        }
      }
      this.audit("roster-publish", this.resolveSession(ctx).accountId, null, `Published roster ${input.from}..${input.to} (${result.affected} shifts).`);
      return result;
    });
  }

  // ---- today / employee ----

  private shiftPunchesSorted(shiftId: string): Punch[] {
    return this.db.punches
      .filter((p) => p.shiftId === shiftId)
      .sort((a, b) => a.serverTime.localeCompare(b.serverTime));
  }

  private openOvernightShift(employeeId: string, nowI: string): Shift | null {
    // A published, overnight shift from a prior day with an open entry.
    const candidates = this.db.shifts.filter(
      (s) => s.employeeId === employeeId && s.published && s.overnight
    );
    for (const s of candidates) {
      const { punchIn, punchOut } = effectivePunches(this.shiftPunchesSorted(s.id));
      if (punchIn && !punchOut) {
        const end = s.expectedEnd;
        // Still open and we are before the exit cutoff.
        if (end && nowI <= addHoursIso(end, 12)) return s;
      }
    }
    return null;
  }

  getToday(ctx: Ctx): Promise<TodayResult> {
    return this.read(() => {
      const { employee } = this.requireEmployee(ctx);
      const cafe = this.cafe();
      const tz = cafe.timeZone;
      const nowI = serverNow();
      const today = localDate(nowI, tz);

      const openOvernight = this.openOvernightShift(employee.id, nowI);
      const todaysShift =
        this.db.shifts.find((s) => s.employeeId === employee.id && s.workDate === today && s.published) ??
        null;
      const shift = openOvernight ?? todaysShift;

      const base = {
        serverTime: nowI,
        cafeName: cafe.name,
        timeZone: tz,
        localDate: today,
        displayName: employee.displayName,
      };

      if (!shift) {
        const planned = this.plannedCellFor(employee.id, today);
        const message =
          planned.plannedDayType === "weeklyOff"
            ? `Weekly off. Next working day: ${this.nextWorkingDate(employee.id, today) ?? "not scheduled"}.`
            : "No shift assigned. Contact your manager.";
        return {
          ...base,
          shift: emptyShiftView(message, planned.plannedDayType),
        };
      }

      return { ...base, shift: this.buildTodayShiftView(shift, nowI) };
    });
  }

  private nextWorkingDate(employeeId: string, fromDate: string): string | null {
    for (let i = 1; i <= 14; i++) {
      const d = addDays(fromDate, i);
      if (this.plannedCellFor(employeeId, d).plannedDayType === "working") return d;
    }
    return null;
  }

  private buildTodayShiftView(shift: Shift, nowI: string): TodayShiftView {
    const { punchIn, punchOut } = effectivePunches(this.shiftPunchesSorted(shift.id));
    const onLeave = Boolean(shift.leaveMarkedAt && shift.leaveMarkedBy);
    const status = deriveDayStatus({
      plannedDayType: shift.plannedDayType,
      expectedStart: shift.expectedStart,
      expectedEnd: shift.expectedEnd,
      punchInIso: punchIn?.serverTime ?? null,
      punchOutIso: punchOut?.serverTime ?? null,
      onLeave,
      nowIso: nowI,
    });
    const hasAnyPunch = Boolean(punchIn || punchOut);
    const elig = leaveEligibility(shift, hasAnyPunch, nowI);

    let nextAction: TodayShiftView["nextAction"] = "none";
    if (onLeave) {
      nextAction = elig.canUndo ? "undo-leave" : "none";
    } else if (shift.plannedDayType === "working") {
      if (!punchIn) {
        const w = shift.expectedStart && shift.expectedEnd
          ? checkPunchInWindow(nowI, shift.expectedStart, shift.expectedEnd)
          : { allowed: false };
        if (w.allowed) nextAction = "punch-in";
      } else if (!punchOut) {
        nextAction = "punch-out";
      }
    }

    return {
      shiftId: shift.id,
      workDate: shift.workDate,
      plannedDayType: shift.plannedDayType,
      scheduledStart: shift.expectedStart,
      scheduledEnd: shift.expectedEnd,
      overnight: shift.overnight,
      status: STATUS_LABELS[status.status],
      onLeave,
      lastPunch: punchOut
        ? { direction: "out", at: punchOut.serverTime, verification: punchOut.verificationOutcome }
        : punchIn
          ? { direction: "in", at: punchIn.serverTime, verification: punchIn.verificationOutcome }
          : null,
      openPunchIn: punchIn && !punchOut ? punchIn.serverTime : null,
      elapsedMinutes:
        punchIn && punchOut
          ? elapsedMinutes(punchIn.serverTime, punchOut.serverTime)
          : punchIn
            ? elapsedMinutes(punchIn.serverTime, nowI)
            : null,
      nextAction,
      canMarkLeave: elig.canMark,
      requireSelfie: this.requireSelfie(),
      recordLocation: this.cafe().locationRecordingEnabled,
      message: null,
    };
  }

  getMyRoster(ctx: Ctx): Promise<RosterDayView[]> {
    return this.read(() => {
      const { employee } = this.requireEmployee(ctx);
      const tz = this.cafe().timeZone;
      const nowI = serverNow();
      const today = localDate(nowI, tz);
      const out: RosterDayView[] = [];
      for (let i = 0; i < 7; i++) {
        const date = addDays(today, i);
        const shift = this.db.shifts.find((s) => s.employeeId === employee.id && s.workDate === date && s.published);
        if (shift) {
          const { punchIn, punchOut } = effectivePunches(this.shiftPunchesSorted(shift.id));
          const onLeave = Boolean(shift.leaveMarkedAt && shift.leaveMarkedBy);
          const status = deriveDayStatus({
            plannedDayType: shift.plannedDayType,
            expectedStart: shift.expectedStart,
            expectedEnd: shift.expectedEnd,
            punchInIso: punchIn?.serverTime ?? null,
            punchOutIso: punchOut?.serverTime ?? null,
            onLeave,
            nowIso: nowI,
          });
          const elig = leaveEligibility(shift, Boolean(punchIn || punchOut), nowI);
          out.push({
            date,
            weekday: weekdayOf(date),
            plannedDayType: shift.plannedDayType,
            scheduledStart: shift.expectedStart ? formatLocalTime(shift.expectedStart, tz) : null,
            scheduledEnd: shift.expectedEnd ? formatLocalTime(shift.expectedEnd, tz) : null,
            onLeave,
            status: STATUS_LABELS[status.status],
            canMarkLeave: elig.canMark,
            shiftId: shift.id,
          });
        } else {
          const planned = this.plannedCellFor(employee.id, date);
          out.push({
            date,
            weekday: weekdayOf(date),
            plannedDayType: planned.plannedDayType,
            scheduledStart: planned.startTime ?? null,
            scheduledEnd: planned.endTime ?? null,
            onLeave: false,
            status: planned.plannedDayType === "weeklyOff" ? "Weekly off" : planned.plannedDayType === "working" ? "Scheduled" : "Unscheduled",
            canMarkLeave: false,
            shiftId: null,
          });
        }
      }
      return out;
    });
  }

  getMyHistory(ctx: Ctx): Promise<HistoryDayView[]> {
    return this.read(() => {
      const { employee } = this.requireEmployee(ctx);
      const tz = this.cafe().timeZone;
      const nowI = serverNow();
      const today = localDate(nowI, tz);
      const shifts = this.db.shifts
        .filter((s) => s.employeeId === employee.id && s.published && s.workDate <= today)
        .sort((a, b) => b.workDate.localeCompare(a.workDate))
        .slice(0, 60);
      return shifts.map((shift) => {
        const { punchIn, punchOut } = effectivePunches(this.shiftPunchesSorted(shift.id));
        const onLeave = Boolean(shift.leaveMarkedAt && shift.leaveMarkedBy);
        const status = deriveDayStatus({
          plannedDayType: shift.plannedDayType,
          expectedStart: shift.expectedStart,
          expectedEnd: shift.expectedEnd,
          punchInIso: punchIn?.serverTime ?? null,
          punchOutIso: punchOut?.serverTime ?? null,
          onLeave,
          nowIso: nowI,
        });
        return {
          date: shift.workDate,
          status: STATUS_LABELS[status.status],
          punchIn: punchIn ? formatLocalTime(punchIn.serverTime, tz) : null,
          punchOut: punchOut ? formatLocalTime(punchOut.serverTime, tz) : null,
          workedMinutes: status.workedMinutes || null,
          flags: status.flags,
        };
      });
    });
  }

  // ---- evidence + punches ----

  async captureEvidence(ctx: Ctx, input: CaptureEvidenceInput): Promise<CaptureEvidenceResult> {
    await this.ready;
    const { employee } = this.requireEmployee(ctx);
    if (input.byteSize > MAX_EVIDENCE_BYTES) throw invalid("Image exceeds the 5 MB limit.");
    const sanitized = await sanitizeImage(input.dataUrl);
    return this.run(() => {
      const shift = this.db.shifts.find((s) => s.id === input.shiftId && s.employeeId === employee.id);
      if (!shift) throw forbidden("NOT_YOUR_SHIFT", "This shift is not yours.");
      const evidence: Evidence = {
        id: uuid(),
        cafeId: this.cafe().id,
        employeeId: employee.id,
        shiftId: shift.id,
        dataUrl: sanitized.dataUrl,
        mimeType: sanitized.mimeType,
        byteSize: sanitized.byteSize,
        createdAt: serverNow(),
      };
      this.db.evidence.push(evidence);
      const token = newToken();
      this.db.evidenceTokens.push({
        token,
        cafeId: this.cafe().id,
        evidenceId: evidence.id,
        employeeId: employee.id,
        shiftId: shift.id,
        expiresAt: new Date(Date.now() + EVIDENCE_TOKEN_TTL_MINUTES * 60_000).toISOString(),
        used: false,
      });
      return { evidenceToken: token, expiresAt: new Date(Date.now() + EVIDENCE_TOKEN_TTL_MINUTES * 60_000).toISOString() };
    });
  }

  createPunch(ctx: Ctx, input: CreatePunchInput): Promise<PunchReceipt> {
    return this.run(() => {
      const { employee, session } = this.requireEmployee(ctx);
      const tz = this.cafe().timeZone;
      const nowI = serverNow();

      // Idempotency: replay returns the original receipt; changed input -> 409.
      const prior = this.db.punches.find((p) => p.requestKey === input.idempotencyKey);
      if (prior) {
        if (prior.shiftId !== input.shiftId || prior.direction !== input.direction) {
          throw conflict("IDEMPOTENCY_CONFLICT", "This request key was used with different input.");
        }
        return this.receiptFor(prior, tz);
      }

      const shift = this.db.shifts.find((s) => s.id === input.shiftId && s.employeeId === employee.id);
      if (!shift) throw forbidden("NOT_YOUR_SHIFT", "This shift is not yours.");
      if (shift.leaveMarkedAt) throw conflict("ON_LEAVE", "You are marked on leave for this shift.");
      if (shift.plannedDayType !== "working") throw conflict("NOT_WORKING", "No punch is required on this day.");
      if (!shift.expectedStart || !shift.expectedEnd) throw conflict("NO_TIMES", "This shift has no scheduled times.");

      const { punchIn, punchOut } = effectivePunches(this.shiftPunchesSorted(shift.id));

      if (input.direction === "in") {
        if (punchIn) throw conflict("ALREADY_IN", "You have already punched in for this shift.");
        // Enforce one open attendance session across all shifts.
        if (this.hasOpenSessionElsewhere(employee.id, shift.id))
          throw conflict("OPEN_SESSION", "Finish your open shift before punching in again.");
        const w = checkPunchInWindow(nowI, shift.expectedStart, shift.expectedEnd);
        if (!w.allowed) throw w.requiresReview ? conflict("WINDOW_CLOSED", w.reason!) : invalid(w.reason!);
      } else {
        if (!punchIn) throw conflict("NO_ENTRY", "You must punch in before punching out.");
        if (punchOut) throw conflict("ALREADY_OUT", "You have already punched out for this shift.");
        const w = checkPunchOutWindow(nowI, shift.expectedEnd);
        if (!w.allowed) throw conflict("WINDOW_CLOSED", w.reason!);
      }

      // Evidence (selfie) handling.
      let evidenceRef: string | null = null;
      if (this.requireSelfie()) {
        if (!input.evidenceToken) throw invalid("A selfie is required for this punch.");
        const et = this.db.evidenceTokens.find((t) => t.token === input.evidenceToken);
        if (!et || et.used || new Date(et.expiresAt).getTime() < Date.now())
          throw invalid("Evidence expired. Please retake the photo.");
        if (et.employeeId !== employee.id || et.shiftId !== shift.id)
          throw forbidden("EVIDENCE_MISMATCH", "Evidence does not match this shift.");
        et.used = true;
        evidenceRef = et.evidenceId;
      }

      // Location handling (R7): never block on distance, but when location
      // recording is enabled a usable position is mandatory for the punch.
      let verification: Punch["verificationOutcome"] = "verified";
      let latitude: number | null = null;
      let longitude: number | null = null;
      let accuracy: number | null = null;
      let locationCaptureTime: string | null = null;
      if (!this.cafe().locationRecordingEnabled) {
        verification = "location-off";
      } else if (input.position && !input.locationUnavailable) {
        latitude = input.position.latitude;
        longitude = input.position.longitude;
        accuracy = input.position.accuracy;
        locationCaptureTime = input.position.captureTime;
        verification = "verified";
      } else {
        throw invalid(
          "Location is required for this punch. Enable location access and try again.",
          [{ field: "location", message: "Location access is required to punch." }],
          "LOCATION_REQUIRED"
        );
      }
      if (!this.requireSelfie() && verification === "verified") {
        // Still verified by server time; evidence not mandated.
      }

      const punch: Punch = {
        id: uuid(),
        cafeId: this.cafe().id,
        shiftId: shift.id,
        employeeId: employee.id,
        direction: input.direction,
        serverTime: nowI,
        actor: session.accountId,
        requestKey: input.idempotencyKey,
        verificationOutcome: verification,
        policyVersion: this.cafe().policyVersion,
        evidenceRef,
        latitude,
        longitude,
        accuracy,
        locationCaptureTime,
        adjusted: false,
        createdAt: nowI,
      };
      this.db.punches.push(punch);
      return this.receiptFor(punch, tz);
    });
  }

  private hasOpenSessionElsewhere(employeeId: string, exceptShiftId: string): boolean {
    const shifts = this.db.shifts.filter((s) => s.employeeId === employeeId && s.id !== exceptShiftId);
    return shifts.some((s) => {
      const { punchIn, punchOut } = effectivePunches(this.shiftPunchesSorted(s.id));
      return punchIn && !punchOut;
    });
  }

  private receiptFor(punch: Punch, tz: string): PunchReceipt {
    const shift = this.db.shifts.find((s) => s.id === punch.shiftId)!;
    const { punchIn, punchOut } = effectivePunches(this.shiftPunchesSorted(shift.id));
    const onLeave = Boolean(shift.leaveMarkedAt && shift.leaveMarkedBy);
    const status = deriveDayStatus({
      plannedDayType: shift.plannedDayType,
      expectedStart: shift.expectedStart,
      expectedEnd: shift.expectedEnd,
      punchInIso: punchIn?.serverTime ?? null,
      punchOutIso: punchOut?.serverTime ?? null,
      onLeave,
      nowIso: serverNow(),
    });
    const localT = formatLocalTime(punch.serverTime, tz);
    return {
      punchId: punch.id,
      direction: punch.direction,
      acceptedTime: toOffsetIso(punch.serverTime, tz),
      verification: punch.verificationOutcome,
      receipt: `Punched ${punch.direction === "in" ? "in" : "out"} at ${localT}`,
      newStatus: STATUS_LABELS[status.status],
      elapsedMinutes:
        punchIn && punchOut ? elapsedMinutes(punchIn.serverTime, punchOut.serverTime) : null,
    };
  }

  // ---- leave ----

  markLeave(ctx: Ctx, shiftId: string): Promise<void> {
    return this.run(() => {
      const { employee, session } = this.requireEmployee(ctx);
      const shift = this.db.shifts.find((s) => s.id === shiftId);
      if (!shift) throw notFound();
      if (shift.employeeId !== employee.id) throw forbidden("NOT_YOUR_SHIFT", "This shift is not yours.");
      const { punchIn, punchOut } = effectivePunches(this.shiftPunchesSorted(shift.id));
      const elig = leaveEligibility(shift, Boolean(punchIn || punchOut), serverNow());
      if (shift.leaveMarkedAt) throw conflict("ALREADY_ON_LEAVE", "Already marked on leave.");
      if (!elig.canMark) throw conflict("LEAVE_NOT_ALLOWED", elig.reason ?? "Leave cannot be marked.");
      shift.leaveMarkedAt = serverNow();
      shift.leaveMarkedBy = session.accountId;
      this.audit("leave-mark", session.accountId, shiftId, `Marked leave on ${shift.workDate}.`);
    });
  }

  undoLeave(ctx: Ctx, shiftId: string): Promise<void> {
    return this.run(() => {
      const { employee, session } = this.requireEmployee(ctx);
      const shift = this.db.shifts.find((s) => s.id === shiftId);
      if (!shift) throw notFound();
      if (shift.employeeId !== employee.id) throw forbidden("NOT_YOUR_SHIFT", "This shift is not yours.");
      if (!shift.leaveMarkedAt) throw conflict("NOT_ON_LEAVE", "This shift is not marked on leave.");
      const elig = leaveEligibility(shift, false, serverNow());
      if (!elig.canUndo) throw conflict("UNDO_NOT_ALLOWED", elig.reason ?? "Leave can no longer be undone.");
      shift.leaveMarkedAt = null;
      shift.leaveMarkedBy = null;
      this.audit("leave-undo", session.accountId, shiftId, `Undid leave on ${shift.workDate}.`);
    });
  }

  // ---- admin attendance ----

  private buildAttendanceRow(shift: Shift, emp: Employee, nowI: string, tz: string): AttendanceRow {
    const punches = this.shiftPunchesSorted(shift.id);
    const { punchIn, punchOut } = effectivePunches(punches);
    const onLeave = Boolean(shift.leaveMarkedAt && shift.leaveMarkedBy);
    const status = deriveDayStatus({
      plannedDayType: shift.plannedDayType,
      expectedStart: shift.expectedStart,
      expectedEnd: shift.expectedEnd,
      punchInIso: punchIn?.serverTime ?? null,
      punchOutIso: punchOut?.serverTime ?? null,
      onLeave,
      nowIso: nowI,
    });
    return {
      shiftId: shift.id,
      employeeId: emp.id,
      displayName: emp.displayName,
      employeeCode: emp.employeeCode,
      date: shift.workDate,
      plannedDayType: shift.plannedDayType,
      scheduledStart: shift.expectedStart ? formatLocalTime(shift.expectedStart, tz) : null,
      scheduledEnd: shift.expectedEnd ? formatLocalTime(shift.expectedEnd, tz) : null,
      punchIn: punchIn ? formatLocalTime(punchIn.serverTime, tz) : null,
      punchOut: punchOut ? formatLocalTime(punchOut.serverTime, tz) : null,
      punchInId: punchIn?.id ?? null,
      punchOutId: punchOut?.id ?? null,
      punchInEvidenceId: punchIn?.evidenceRef ?? null,
      punchOutEvidenceId: punchOut?.evidenceRef ?? null,
      workedMinutes: status.workedMinutes || null,
      status: status.status,
      flags: status.flags,
      onLeave,
      hasAdjustment: punches.some((p) => p.adjusted),
    };
  }

  getTodayDashboard(ctx: Ctx): Promise<TodayDashboard> {
    return this.read(() => {
      this.requireAdmin(ctx);
      const tz = this.cafe().timeZone;
      const nowI = serverNow();
      const today = localDate(nowI, tz);
      const rows: AttendanceRow[] = [];
      for (const emp of this.activeEmployeesInRange(today, today)) {
        const shift = this.db.shifts.find((s) => s.employeeId === emp.id && s.workDate === today && s.published);
        if (shift) rows.push(this.buildAttendanceRow(shift, emp, nowI, tz));
      }
      return {
        localDate: today,
        scheduledHeadcount: rows.filter((r) => r.plannedDayType === "working").length,
        currentlyWorking: rows.filter((r) => r.status === "working").length,
        completedShifts: rows.filter((r) => r.status === "present").length,
        weeklyOffs: rows.filter((r) => r.status === "weekly-off").length,
        needsReview: rows.filter((r) => r.status === "missing-exit" || r.status === "absent").length,
        rows,
      };
    });
  }

  getAttendance(ctx: Ctx, query: AttendanceQuery): Promise<AttendanceRow[]> {
    return this.read(() => {
      this.requireAdmin(ctx);
      const tz = this.cafe().timeZone;
      const nowI = serverNow();
      const rows: AttendanceRow[] = [];
      const employees = this.db.employees.filter(
        (e) => e.cafeId === this.cafe().id && (!query.employeeId || e.id === query.employeeId)
      );
      for (const emp of employees) {
        const shifts = this.db.shifts.filter(
          (s) => s.employeeId === emp.id && s.published && s.workDate >= query.from && s.workDate <= query.to
        );
        for (const shift of shifts) {
          const row = this.buildAttendanceRow(shift, emp, nowI, tz);
          if (!query.status || row.status === query.status) rows.push(row);
        }
      }
      return rows.sort((a, b) => a.date.localeCompare(b.date) || a.displayName.localeCompare(b.displayName));
    });
  }

  addAdjustment(ctx: Ctx, shiftId: string, input: AddAdjustmentInput): Promise<void> {
    return this.run(() => {
      const admin = this.requireAdmin(ctx);
      const shift = this.db.shifts.find((s) => s.id === shiftId);
      if (!shift) throw notFound();
      if (!input.reason.trim()) throw invalid("A reason is required.", [{ field: "reason", message: "A reason is required." }]);
      const tz = this.cafe().timeZone;
      const nowI = serverNow();

      // Apply changes to a working copy, then validate the resulting pair.
      for (const change of input.changes) {
        if (change.action === "remove") {
          const idx = this.db.punches.findIndex((p) => p.id === change.punchId);
          if (idx === -1) throw notFound("PUNCH_NOT_FOUND", "Punch not found.");
          const removed = this.db.punches[idx];
          this.db.adjustments.push(this.makeAdjustment(shift.id, removed.id, "removed", formatLocalTime(removed.serverTime, tz), null, input.reason, admin.accountId));
          this.db.punches.splice(idx, 1);
        } else if (change.action === "edit") {
          const p = this.db.punches.find((x) => x.id === change.punchId);
          if (!p) throw notFound("PUNCH_NOT_FOUND", "Punch not found.");
          if (!change.time || !isValidTime(change.time)) throw invalid("A valid time is required.");
          const newInstant = localTimeToInstant(shift.workDate, change.time, tz, shift.overnight && change.direction === "out");
          if (newInstant > nowI) throw invalid("Times cannot be in the future.");
          const original = formatLocalTime(p.serverTime, tz);
          p.serverTime = newInstant;
          p.adjusted = true;
          this.db.adjustments.push(this.makeAdjustment(shift.id, p.id, "serverTime", original, change.time, input.reason, admin.accountId));
        } else {
          // add
          if (!change.time || !isValidTime(change.time)) throw invalid("A valid time is required.");
          const newInstant = localTimeToInstant(shift.workDate, change.time, tz, shift.overnight && change.direction === "out");
          if (newInstant > nowI) throw invalid("Times cannot be in the future.");
          const punch: Punch = {
            id: uuid(),
            cafeId: this.cafe().id,
            shiftId: shift.id,
            employeeId: shift.employeeId,
            direction: change.direction,
            serverTime: newInstant,
            actor: admin.accountId,
            requestKey: uuid(),
            verificationOutcome: "no-evidence",
            policyVersion: this.cafe().policyVersion,
            evidenceRef: null,
            adjusted: true,
            createdAt: nowI,
          };
          this.db.punches.push(punch);
          this.db.adjustments.push(this.makeAdjustment(shift.id, punch.id, "added", null, change.time, input.reason, admin.accountId));
        }
      }

      // Validate resulting pair: exit must not precede entry.
      const { punchIn, punchOut } = effectivePunches(this.shiftPunchesSorted(shift.id));
      if (punchIn && punchOut && punchOut.serverTime < punchIn.serverTime) {
        throw invalid("An exit cannot be before the entry.");
      }
      this.audit("attendance-adjust", admin.accountId, shiftId, `Adjusted ${shift.workDate}: ${input.reason.trim()}`);
    });
  }

  private makeAdjustment(
    shiftId: string,
    punchId: string | null,
    field: "serverTime" | "direction" | "added" | "removed",
    original: string | null,
    replacement: string | null,
    reason: string,
    actor: string
  ) {
    return {
      id: uuid(),
      cafeId: this.cafe().id,
      shiftId,
      affectedPunchId: punchId,
      field,
      originalValue: original,
      replacementValue: replacement,
      reason: reason.trim(),
      actor,
      createdAt: serverNow(),
    };
  }

  requestEvidenceAccess(ctx: Ctx, evidenceId: string): Promise<EvidenceAccessResult> {
    return this.run(() => {
      const admin = this.requireAdmin(ctx);
      const ev = this.db.evidence.find((e) => e.id === evidenceId && e.cafeId === this.cafe().id);
      if (!ev) throw notFound();
      const token = newToken();
      const expiresAt = new Date(Date.now() + EVIDENCE_ACCESS_TTL_MINUTES * 60_000).toISOString();
      this.db.evidenceAccessTokens.push({ token, cafeId: this.cafe().id, evidenceId, expiresAt, used: false });
      this.audit("evidence-access", admin.accountId, evidenceId, "Issued an expiring evidence access link.");
      return { accessToken: token, expiresAt };
    });
  }

  getEvidenceByAccessToken(accessToken: string): Promise<EvidenceDetail> {
    return this.run(() => {
      const t = this.db.evidenceAccessTokens.find((x) => x.token === accessToken);
      if (!t || t.used || new Date(t.expiresAt).getTime() < Date.now())
        throw unauthorized("EVIDENCE_LINK_EXPIRED", "This evidence link has expired.");
      t.used = true;
      const ev = this.db.evidence.find((e) => e.id === t.evidenceId);
      if (!ev) throw notFound();
      // Join the owning punch to surface the captured location beside the photo.
      const punch = this.db.punches.find((p) => p.evidenceRef === ev.id);
      const recordingOff = punch?.verificationOutcome === "location-off";
      const available = punch?.latitude != null && punch?.longitude != null;
      return {
        evidence: ev,
        verification: punch?.verificationOutcome ?? "no-evidence",
        serverTime: punch?.serverTime ?? ev.createdAt,
        timeZone: this.cafe().timeZone,
        location: {
          recordingOff,
          available,
          latitude: punch?.latitude ?? null,
          longitude: punch?.longitude ?? null,
          accuracy: punch?.accuracy ?? null,
          captureTime: punch?.locationCaptureTime ?? null,
        },
      };
    });
  }

  // ---- reports ----

  private employeesActiveInMonth(from: string, to: string, employeeId?: string): Employee[] {
    return this.db.employees.filter(
      (e) =>
        e.cafeId === this.cafe().id &&
        (!employeeId || e.id === employeeId) &&
        e.activePeriods.some((p) => p.from <= to && (!p.to || p.to >= from))
    );
  }

  getMonthlyReport(ctx: Ctx, month: string, employeeId?: string): Promise<MonthlyReport> {
    return this.read(() => {
      this.requireAdmin(ctx);
      const { from, to } = monthBounds(month);
      return buildMonthlyReport({
        month,
        from,
        to,
        timeZone: this.cafe().timeZone,
        nowIso: serverNow(),
        employees: this.employeesActiveInMonth(from, to, employeeId),
        shifts: this.db.shifts.filter((s) => s.published),
        punches: this.db.punches,
      });
    });
  }

  exportMonthlyCsv(ctx: Ctx, month: string, kind: CsvKind, employeeId?: string): Promise<string> {
    return this.run(() => {
      const admin = this.requireAdmin(ctx);
      const { from, to } = monthBounds(month);
      const report = buildMonthlyReport({
        month,
        from,
        to,
        timeZone: this.cafe().timeZone,
        nowIso: serverNow(),
        employees: this.employeesActiveInMonth(from, to, employeeId),
        shifts: this.db.shifts.filter((s) => s.published),
        punches: this.db.punches,
      });
      this.audit("report-export", admin.accountId, null, `Exported ${kind} CSV for ${month}.`);
      return kind === "summary" ? monthlySummaryCsv(report) : dailyCsv(report);
    });
  }

  // ---- settings + audit ----

  getSettings(ctx: Ctx): Promise<CafeSettings> {
    return this.read(() => {
      this.requireAdmin(ctx);
      const cafe = this.cafe();
      return {
        name: cafe.name,
        timeZone: cafe.timeZone,
        locationRecordingEnabled: cafe.locationRecordingEnabled,
        requireSelfie: this.requireSelfie(),
        policyVersion: cafe.policyVersion,
      };
    });
  }

  updateSettings(ctx: Ctx, input: UpdateSettingsInput): Promise<CafeSettings> {
    return this.run(() => {
      const admin = this.requireAdmin(ctx);
      const cafe = this.cafe() as Cafe & { requireSelfie?: boolean };
      const changes: string[] = [];
      if (input.name !== undefined && input.name.trim() && input.name.trim() !== cafe.name) {
        changes.push(`name -> ${input.name.trim()}`);
        cafe.name = input.name.trim();
      }
      if (input.timeZone !== undefined && input.timeZone.trim() && input.timeZone.trim() !== cafe.timeZone) {
        changes.push(`time zone -> ${input.timeZone.trim()}`);
        cafe.timeZone = input.timeZone.trim();
      }
      if (input.locationRecordingEnabled !== undefined && input.locationRecordingEnabled !== cafe.locationRecordingEnabled) {
        changes.push(`location recording -> ${input.locationRecordingEnabled ? "on" : "off"}`);
        cafe.locationRecordingEnabled = input.locationRecordingEnabled;
      }
      if (input.requireSelfie !== undefined && input.requireSelfie !== (cafe.requireSelfie !== false)) {
        changes.push(`selfie requirement -> ${input.requireSelfie ? "on" : "off"}`);
        cafe.requireSelfie = input.requireSelfie;
      }
      if (changes.length) {
        cafe.policyVersion += 1;
        this.audit("setting-change", admin.accountId, cafe.id, `Settings changed: ${changes.join(", ")}.`);
      }
      return {
        name: cafe.name,
        timeZone: cafe.timeZone,
        locationRecordingEnabled: cafe.locationRecordingEnabled,
        requireSelfie: cafe.requireSelfie !== false,
        policyVersion: cafe.policyVersion,
      };
    });
  }

  getAuditLog(ctx: Ctx): Promise<AuditEntry[]> {
    return this.read(() => {
      this.requireAdmin(ctx);
      return [...this.db.auditEntries]
        .filter((a) => a.cafeId === this.cafe().id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 200);
    });
  }
}

// ---- small helpers ----

function emptyShiftView(message: string, plannedDayType: "working" | "weeklyOff" | "unscheduled"): TodayShiftView {
  return {
    shiftId: null,
    workDate: null,
    plannedDayType: plannedDayType === "weeklyOff" ? "weeklyOff" : plannedDayType === "working" ? "working" : "unscheduled",
    scheduledStart: null,
    scheduledEnd: null,
    overnight: false,
    status: plannedDayType === "weeklyOff" ? "Weekly off" : "No shift",
    onLeave: false,
    lastPunch: null,
    openPunchIn: null,
    elapsedMinutes: null,
    nextAction: "none",
    canMarkLeave: false,
    requireSelfie: false,
    recordLocation: false,
    message,
  };
}

function addHoursIso(iso: string, hours: number): string {
  return new Date(new Date(iso).getTime() + hours * 3600_000).toISOString();
}

function toOffsetIso(iso: string, tz: string): string {
  return toLocalIso(iso, tz);
}
