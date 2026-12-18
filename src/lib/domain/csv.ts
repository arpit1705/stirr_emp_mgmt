// CSV formatting for month-close exports. Evidence (photos, exact positions)
// is never included. Leading formula characters are neutralized to prevent
// spreadsheet formula execution.

import type { MonthlyReport } from "../data/dto";
import { STATUS_LABELS, FLAG_LABELS } from "./status";

/** Neutralize cells that could be interpreted as spreadsheet formulas. */
function safeCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  if (/[",\n]/.test(s)) {
    s = '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

function row(cells: (string | number | null | undefined)[]): string {
  return cells.map(safeCell).join(",");
}

function minutesToHm(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function monthlySummaryCsv(report: MonthlyReport): string {
  const lines: string[] = [];
  lines.push(row(["Cafe time zone", report.timeZone]));
  lines.push(row(["Generated at", report.generatedAt]));
  lines.push(row(["Month", report.month]));
  lines.push("");
  lines.push(
    row([
      "Employee",
      "Code",
      "Planned working days",
      "Present",
      "Absent",
      "Open records",
      "Weekly offs",
      "On leave",
      "Late arrivals",
      "Worked time",
    ])
  );
  for (const e of report.employees) {
    lines.push(
      row([
        e.displayName,
        e.employeeCode,
        e.plannedWorkingDays,
        e.present,
        e.absent,
        e.openRecords,
        e.weeklyOffs,
        e.onLeave,
        e.lateArrivals,
        minutesToHm(e.workedMinutes),
      ])
    );
  }
  return lines.join("\n");
}

export function dailyCsv(report: MonthlyReport): string {
  const lines: string[] = [];
  lines.push(row(["Cafe time zone", report.timeZone]));
  lines.push(row(["Generated at", report.generatedAt]));
  lines.push(row(["Month", report.month]));
  lines.push("");
  lines.push(
    row([
      "Employee",
      "Code",
      "Date",
      "Day type",
      "Planned start",
      "Planned end",
      "Actual in",
      "Actual out",
      "Status",
      "Worked minutes",
      "Flags",
      "Adjusted",
    ])
  );
  for (const e of report.employees) {
    for (const d of e.ledger) {
      lines.push(
        row([
          e.displayName,
          e.employeeCode,
          d.date,
          d.dayType,
          d.plannedStart,
          d.plannedEnd,
          d.actualIn,
          d.actualOut,
          STATUS_LABELS[d.status],
          d.workedMinutes,
          d.flags.map((f) => FLAG_LABELS[f] ?? f).join("; "),
          d.adjusted ? "yes" : "no",
        ])
      );
    }
  }
  return lines.join("\n");
}
