// Core domain entity types. These mirror the PRD "Data model and integrity"
// section. All event instants are stored as UTC ISO strings; local dates are
// derived using the cafe's IANA time zone. Keys are UUID strings.

export type Role = "admin" | "employee";

export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday ... 6 = Saturday

/** Verification policy configured by the cafe. */
export interface VerificationPolicy {
  /** Require a selfie on each punch. */
  requireSelfie: boolean;
  /** Record device location on punches when available. */
  recordLocation: boolean;
  /** Monotonic version, bumped whenever policy/settings change. */
  policyVersion: number;
}

export interface Cafe {
  id: string;
  name: string;
  /** IANA time zone, e.g. "Asia/Kolkata". */
  timeZone: string;
  /** Master toggle: record location with punches for all staff. */
  locationRecordingEnabled: boolean;
  policyVersion: number;
  /** True once the first admin has completed setup. */
  setupComplete: boolean;
  createdAt: string;
}

/** An active employment period. Reactivation starts a new period. */
export interface ActivePeriod {
  /** Local date (YYYY-MM-DD) the period starts (joining date). */
  from: string;
  /** Local date (YYYY-MM-DD) the period ends, or null while active. */
  to: string | null;
}

export type InvitationState = "pending" | "active" | "deactivated";

/** A login account. Admins and employees are both accounts. */
export interface Account {
  id: string;
  cafeId: string;
  role: Role;
  /** Unique login identifier within the cafe (e.g. email or username). */
  login: string;
  displayName: string;
  /** Present for employee accounts; links to the Employee record. */
  employeeId?: string;
  /** Set once the account is activated. Local-only obfuscated hash. */
  passwordHash?: string | null;
  /** When true, login is disabled (deactivated employee). */
  loginDisabled: boolean;
}

export interface Employee {
  id: string;
  cafeId: string;
  accountId: string;
  displayName: string;
  /** Unique within a cafe. */
  employeeCode: string;
  login: string;
  /** Local joining date YYYY-MM-DD. */
  joiningDate: string;
  invitationState: InvitationState;
  /** Employment periods; last entry is current when `to` is null. */
  activePeriods: ActivePeriod[];
  createdAt: string;
}

/** A single-use activation / setup token. */
export interface ActivationToken {
  token: string;
  cafeId: string;
  /** "admin-setup" for the first admin, otherwise the employee account id. */
  purpose: "admin-setup" | "employee-activation";
  accountId?: string;
  employeeId?: string;
  used: boolean;
  createdAt: string;
}

/** One weekday's planned configuration within a schedule version. */
export interface WeekdayPlan {
  weekday: Weekday;
  weeklyOff: boolean;
  /** Local start time "HH:mm" (required when !weeklyOff). */
  startTime?: string;
  /** Local end time "HH:mm" (required when !weeklyOff). */
  endTime?: string;
  /** True when endTime <= startTime, meaning the shift ends next day. */
  overnight?: boolean;
}

/** A versioned recurring weekly schedule for an employee. */
export interface ScheduleVersion {
  id: string;
  cafeId: string;
  employeeId: string;
  /** Effective local date range start YYYY-MM-DD (inclusive). */
  effectiveFrom: string;
  /** Effective local date range end YYYY-MM-DD (inclusive), or null. */
  effectiveTo: string | null;
  /** Exactly 7 entries, one per weekday. */
  weekdays: WeekdayPlan[];
  version: number;
  createdAt: string;
}

export type PlannedDayType = "working" | "weeklyOff" | "unscheduled";

/** A concrete work date for an employee. One row per employee per work date. */
export interface Shift {
  id: string;
  cafeId: string;
  employeeId: string;
  /** Local work date YYYY-MM-DD. */
  workDate: string;
  plannedDayType: PlannedDayType;
  /** Expected start instant (UTC ISO), null for non-working days. */
  expectedStart: string | null;
  /** Expected end instant (UTC ISO), null for non-working days. */
  expectedEnd: string | null;
  /** Whether the planned shift crosses midnight. */
  overnight: boolean;
  scheduleVersionId: string | null;
  /** Set when this shift was created/modified as a date override. */
  overrideReason: string | null;
  published: boolean;
  /** Leave markers (R8). A populated pair means "On leave". */
  leaveMarkedAt: string | null;
  leaveMarkedBy: string | null;
  createdAt: string;
}

export type PunchDirection = "in" | "out";

export type VerificationOutcome =
  | "verified"
  | "location-unavailable"
  | "location-off"
  | "no-evidence";

/** An immutable punch event. */
export interface Punch {
  id: string;
  cafeId: string;
  shiftId: string;
  employeeId: string;
  direction: PunchDirection;
  /** Server-authoritative instant (UTC ISO). */
  serverTime: string;
  /** Account id that created the event. */
  actor: string;
  /** Idempotency / request key for dedupe. */
  requestKey: string;
  verificationOutcome: VerificationOutcome;
  policyVersion: number;
  /** Reference to private evidence (photo) blob, if any. */
  evidenceRef: string | null;
  /** Optional captured coordinates (stored with private evidence). */
  latitude?: number | null;
  longitude?: number | null;
  accuracy?: number | null;
  locationCaptureTime?: string | null;
  /** True when produced by an admin correction rather than a device punch. */
  adjusted: boolean;
  createdAt: string;
}

/** An audited correction to attendance. */
export interface Adjustment {
  id: string;
  cafeId: string;
  shiftId: string;
  /** The punch affected, or null when adding a missing punch. */
  affectedPunchId: string | null;
  field: "serverTime" | "direction" | "added" | "removed";
  originalValue: string | null;
  replacementValue: string | null;
  reason: string;
  actor: string;
  createdAt: string;
}

export type AuditAction =
  | "report-export"
  | "evidence-access"
  | "setting-change"
  | "leave-mark"
  | "leave-undo"
  | "employee-create"
  | "employee-update"
  | "employee-deactivate"
  | "employee-reactivate"
  | "roster-publish"
  | "attendance-adjust";

export interface AuditEntry {
  id: string;
  cafeId: string;
  action: AuditAction;
  actor: string;
  /** Free-form target reference (employee id, shift id, setting key). */
  target: string | null;
  /** Human-readable detail. Must never contain photos or exact positions. */
  detail: string;
  createdAt: string;
}

/** Private evidence blob (selfie). Stored separately from punches. */
export interface Evidence {
  id: string;
  cafeId: string;
  employeeId: string;
  shiftId: string;
  /** Data URL of the (metadata-stripped) captured image. */
  dataUrl: string;
  mimeType: string;
  byteSize: number;
  createdAt: string;
}

/** Short-lived single-use token binding captured evidence to a punch. */
export interface EvidenceToken {
  token: string;
  cafeId: string;
  evidenceId: string;
  employeeId: string;
  shiftId: string;
  expiresAt: string;
  used: boolean;
}

/** Short-lived single-use token granting an admin access to view evidence. */
export interface EvidenceAccessToken {
  token: string;
  cafeId: string;
  evidenceId: string;
  expiresAt: string;
  used: boolean;
}

export interface Session {
  token: string;
  accountId: string;
  cafeId: string;
  role: Role;
  createdAt: string;
  expiresAt: string;
}

/** The full persisted database shape for the local store / seed. */
export interface Database {
  cafes: Cafe[];
  accounts: Account[];
  employees: Employee[];
  activationTokens: ActivationToken[];
  scheduleVersions: ScheduleVersion[];
  shifts: Shift[];
  punches: Punch[];
  adjustments: Adjustment[];
  auditEntries: AuditEntry[];
  evidence: Evidence[];
  evidenceTokens: EvidenceToken[];
  evidenceAccessTokens: EvidenceAccessToken[];
  sessions: Session[];
}
