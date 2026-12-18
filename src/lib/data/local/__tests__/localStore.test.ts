import { describe, it, expect, beforeEach } from "vitest";
import { DateTime } from "luxon";
import { LocalDataClient } from "../localStore";
import { buildSeed } from "../seed";
import { saveDatabase, clearDatabase } from "../persistence";
import { AppError } from "../../errors";
import { blankWeek } from "../../../domain/schedule";
import type { Ctx } from "../../DataClient";
import type { Database } from "../../types";

const TZ = "Asia/Kolkata";

async function seedWith(mutate: (db: Database) => void): Promise<LocalDataClient> {
  await clearDatabase();
  const db = buildSeed();
  mutate(db);
  await saveDatabase(db);
  return new LocalDataClient();
}

function addControlledShift(db: Database, login: string, offsetDays: number): string {
  const emp = db.employees.find((e) => e.login === login)!;
  db.shifts = db.shifts.filter((s) => !(s.employeeId === emp.id && sameDay(s.workDate, offsetDays)));
  const now = DateTime.utc().plus({ days: offsetDays });
  const workDate = now.setZone(TZ).toISODate()!;
  const id = `ctl-${login}-${offsetDays}`;
  db.shifts.push({
    id,
    cafeId: db.cafes[0].id,
    employeeId: emp.id,
    workDate,
    plannedDayType: "working",
    expectedStart: now.minus({ minutes: 30 }).toISO()!,
    expectedEnd: now.plus({ hours: 8 }).toISO()!,
    overnight: false,
    scheduleVersionId: null,
    overrideReason: null,
    published: true,
    leaveMarkedAt: null,
    leaveMarkedBy: null,
    createdAt: now.toISO()!,
  });
  return id;
}

function sameDay(dateStr: string, offsetDays: number): boolean {
  return dateStr === DateTime.utc().plus({ days: offsetDays }).setZone(TZ).toISODate();
}

describe("LocalDataClient auth model", () => {
  it("admin uses hardcoded credentials; employees use admin-set credentials", async () => {
    const client = await seedWith(() => {});

    // Hardcoded admin login.
    const admin = await client.createSession("admin", "admin123");
    const adminCtx: Ctx = { token: admin.token };
    expect((await client.getMe(adminCtx)).role).toBe("admin");
    await expect(client.createSession("admin", "wrong")).rejects.toMatchObject({ kind: "unauthorized" });

    // Admin creates an employee with a user id + password.
    const created = await client.createEmployee(adminCtx, {
      displayName: "New Hire",
      employeeCode: "E900",
      login: "newbie",
      password: "secret1",
      joiningDate: "2026-12-01",
      weekdays: blankWeek(),
    });
    expect(created.invitationState).toBe("active");

    // Employee can sign in with those credentials.
    const emp = await client.createSession("newbie", "secret1");
    expect((await client.getMe({ token: emp.token })).role).toBe("employee");
    await expect(client.createSession("newbie", "nope")).rejects.toMatchObject({ kind: "unauthorized" });
  });

  it("resets an employee password from the admin form", async () => {
    const client = await seedWith(() => {});
    const admin = await client.createSession("admin", "admin123");
    const adminCtx: Ctx = { token: admin.token };
    const aarav = (await client.listEmployees(adminCtx)).find((e) => e.login === "aarav")!;

    await client.updateEmployee(adminCtx, aarav.id, { password: "brandnew" });
    await expect(client.createSession("aarav", "pass123")).rejects.toMatchObject({ kind: "unauthorized" });
    const ok = await client.createSession("aarav", "brandnew");
    expect(ok.role).toBe("employee");
  });
});

describe("LocalDataClient punches (R4/R5)", () => {
  let client: LocalDataClient;
  let ctx: Ctx;
  let shiftId: string;

  beforeEach(async () => {
    client = await seedWith((db) => {
      (db.cafes[0] as { requireSelfie?: boolean }).requireSelfie = false;
      db.cafes[0].locationRecordingEnabled = false;
      shiftId = addControlledShift(db, "aarav", 0);
    });
    const session = await client.createSession("aarav", "pass123");
    ctx = { token: session.token };
  });

  it("is idempotent: the same key returns the original receipt", async () => {
    const r1 = await client.createPunch(ctx, { shiftId, direction: "in", idempotencyKey: "k1" });
    const r2 = await client.createPunch(ctx, { shiftId, direction: "in", idempotencyKey: "k1" });
    expect(r2.punchId).toBe(r1.punchId);
    expect(r1.receipt).toMatch(/Punched in at/);
  });

  it("rejects reusing a key with changed input (409)", async () => {
    await client.createPunch(ctx, { shiftId, direction: "in", idempotencyKey: "k1" });
    await expect(
      client.createPunch(ctx, { shiftId, direction: "out", idempotencyKey: "k1" })
    ).rejects.toMatchObject({ kind: "conflict" } satisfies Partial<AppError>);
  });

  it("rejects a second entry on the same shift", async () => {
    await client.createPunch(ctx, { shiftId, direction: "in", idempotencyKey: "k1" });
    await expect(
      client.createPunch(ctx, { shiftId, direction: "in", idempotencyKey: "k2" })
    ).rejects.toMatchObject({ kind: "conflict" });
  });

  it("produces one valid pair and computes elapsed minutes", async () => {
    await client.createPunch(ctx, { shiftId, direction: "in", idempotencyKey: "k1" });
    const out = await client.createPunch(ctx, { shiftId, direction: "out", idempotencyKey: "k2" });
    expect(out.direction).toBe("out");
    expect(out.elapsedMinutes).toBeGreaterThanOrEqual(0);
  });
});

describe("LocalDataClient mandatory location", () => {
  let client: LocalDataClient;
  let ctx: Ctx;
  let shiftId: string;

  beforeEach(async () => {
    client = await seedWith((db) => {
      (db.cafes[0] as { requireSelfie?: boolean }).requireSelfie = false;
      db.cafes[0].locationRecordingEnabled = true; // location required
      shiftId = addControlledShift(db, "aarav", 0);
    });
    const session = await client.createSession("aarav", "pass123");
    ctx = { token: session.token };
  });

  it("rejects a punch with no usable position", async () => {
    await expect(
      client.createPunch(ctx, { shiftId, direction: "in", idempotencyKey: "k1" })
    ).rejects.toMatchObject({ code: "LOCATION_REQUIRED" });
  });

  it("accepts a punch when a position is provided", async () => {
    const receipt = await client.createPunch(ctx, {
      shiftId,
      direction: "in",
      idempotencyKey: "k1",
      position: { latitude: 12.97, longitude: 77.59, accuracy: 15, captureTime: new Date().toISOString() },
    });
    expect(receipt.verification).toBe("verified");
  });
});

describe("LocalDataClient leave (R8)", () => {
  let client: LocalDataClient;
  let ctx: Ctx;
  let futureShift: string;

  beforeEach(async () => {
    client = await seedWith((db) => {
      (db.cafes[0] as { requireSelfie?: boolean }).requireSelfie = false;
      db.cafes[0].locationRecordingEnabled = false;
      futureShift = addControlledShift(db, "aarav", 1);
    });
    const session = await client.createSession("aarav", "pass123");
    ctx = { token: session.token };
  });

  it("marks leave, blocks re-marking, and suppresses punches", async () => {
    await client.markLeave(ctx, futureShift);
    await expect(client.markLeave(ctx, futureShift)).rejects.toMatchObject({ kind: "conflict" });
    await expect(
      client.createPunch(ctx, { shiftId: futureShift, direction: "in", idempotencyKey: "k1" })
    ).rejects.toMatchObject({ kind: "conflict" });
  });

  it("undo restores the shift so a punch is allowed", async () => {
    await client.markLeave(ctx, futureShift);
    await client.undoLeave(ctx, futureShift);
    // Not yet in-window (starts tomorrow), so punching now fails as "too early"
    // (invalid) rather than an ON_LEAVE conflict - proving the marker cleared.
    await expect(
      client.createPunch(ctx, { shiftId: futureShift, direction: "in", idempotencyKey: "k1" })
    ).rejects.toMatchObject({ kind: "invalid" });
  });
});

describe("LocalDataClient admin correction (R9 example continued)", () => {
  it("correcting the missing exit raises Present from 22 to 23", async () => {
    const client = await seedWith(() => {});
    const admin = await client.createSession("admin", "admin123");
    const actx: Ctx = { token: admin.token };

    const before = await client.getMonthlyReport(actx, "2026-11");
    const riyaBefore = before.employees.find((e) => e.employeeCode === "E003")!;
    expect(riyaBefore.present).toBe(22);
    expect(riyaBefore.openRecords).toBe(1);

    const rows = await client.getAttendance(actx, { from: "2026-11-05", to: "2026-11-05" });
    const row = rows.find((r) => r.employeeCode === "E003" && r.status === "missing-exit")!;
    expect(row).toBeTruthy();

    await client.addAdjustment(actx, row.shiftId!, {
      reason: "Employee forgot to punch out",
      changes: [{ action: "add", direction: "out", time: "17:00" }],
    });

    const after = await client.getMonthlyReport(actx, "2026-11");
    const riyaAfter = after.employees.find((e) => e.employeeCode === "E003")!;
    expect(riyaAfter.present).toBe(23);
    expect(riyaAfter.openRecords).toBe(0);
  });
});
