// Time zone helpers. We store UTC instants and derive local (cafe) dates and
// times using the cafe's IANA time zone via luxon.

import { DateTime } from "luxon";

/** Current UTC instant as ISO string (server-authoritative time source). */
export function nowIso(): string {
  return DateTime.utc().toISO()!;
}

/** Local date (YYYY-MM-DD) for an instant in the given zone. */
export function localDate(iso: string, zone: string): string {
  return DateTime.fromISO(iso, { zone: "utc" }).setZone(zone).toISODate()!;
}

/** Today's local date (YYYY-MM-DD) in the given zone. */
export function todayLocalDate(zone: string, nowIsoStr: string = nowIso()): string {
  return localDate(nowIsoStr, zone);
}

/** Local weekday 0..6 (Sun..Sat) for a local date string. */
export function weekdayOf(dateStr: string): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  // luxon weekday: 1=Mon..7=Sun. Convert to 0=Sun..6=Sat.
  const wd = DateTime.fromISO(dateStr).weekday; // 1..7
  return (wd % 7) as 0 | 1 | 2 | 3 | 4 | 5 | 6;
}

/**
 * Convert a local date + "HH:mm" in the given zone to a UTC ISO instant.
 * When `nextDay` is true, add one day (overnight end time).
 */
export function localTimeToInstant(
  dateStr: string,
  time: string,
  zone: string,
  nextDay = false
): string {
  const [h, m] = time.split(":").map((n) => parseInt(n, 10));
  let dt = DateTime.fromISO(dateStr, { zone }).set({
    hour: h,
    minute: m,
    second: 0,
    millisecond: 0,
  });
  if (nextDay) dt = dt.plus({ days: 1 });
  return dt.toUTC().toISO()!;
}

/** Format an instant as cafe-local "HH:mm". */
export function formatLocalTime(iso: string, zone: string): string {
  return DateTime.fromISO(iso, { zone: "utc" }).setZone(zone).toFormat("HH:mm");
}

/** Format an instant as an ISO 8601 string with the cafe-local offset. */
export function toLocalIso(iso: string, zone: string): string {
  return DateTime.fromISO(iso, { zone: "utc" }).setZone(zone).toISO()!;
}

/** Add days to a local date string. */
export function addDays(dateStr: string, days: number): string {
  return DateTime.fromISO(dateStr).plus({ days }).toISODate()!;
}

/** Inclusive list of local date strings between from and to. */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  let d = DateTime.fromISO(from);
  const end = DateTime.fromISO(to);
  while (d <= end) {
    out.push(d.toISODate()!);
    d = d.plus({ days: 1 });
  }
  return out;
}

/** First and last local date of a YYYY-MM month. */
export function monthBounds(month: string): { from: string; to: string } {
  const start = DateTime.fromISO(`${month}-01`);
  const end = start.endOf("month");
  return { from: start.toISODate()!, to: end.toISODate()! };
}

/** Whether two "HH:mm" times are equal. */
export function timesEqual(a: string, b: string): boolean {
  return a === b;
}

/** True when end <= start, i.e. the shift crosses midnight. */
export function isOvernight(start: string, end: string): boolean {
  return toMinutes(end) <= toMinutes(start);
}

/** Minutes since midnight for "HH:mm". */
export function toMinutes(time: string): number {
  const [h, m] = time.split(":").map((n) => parseInt(n, 10));
  return h * 60 + m;
}

/** Elapsed whole minutes between two instants (b - a), rounded from seconds. */
export function elapsedMinutes(aIso: string, bIso: string): number {
  const a = DateTime.fromISO(aIso, { zone: "utc" });
  const b = DateTime.fromISO(bIso, { zone: "utc" });
  const seconds = Math.max(0, Math.round(b.diff(a, "seconds").seconds));
  return Math.round(seconds / 60);
}

/** Elapsed seconds between two instants (b - a). */
export function elapsedSeconds(aIso: string, bIso: string): number {
  const a = DateTime.fromISO(aIso, { zone: "utc" });
  const b = DateTime.fromISO(bIso, { zone: "utc" });
  return Math.max(0, Math.round(b.diff(a, "seconds").seconds));
}

/** Validate an HH:mm string. */
export function isValidTime(time: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
}
