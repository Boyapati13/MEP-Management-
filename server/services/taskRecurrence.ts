import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { DAY_MS, formatIsoDay, parseIsoDay } from "./scheduleService";

type Frequency = "once" | "daily" | "weekly" | "monthly";

export function getTaskOccurrences(first: unknown, through: unknown, frequency: unknown) {
  const start = typeof first === "string" && /^\d{4}-\d{2}-\d{2}$/.test(first)
    ? parseIsoDay(first) : null;
  const end = typeof through === "string" && /^\d{4}-\d{2}-\d{2}$/.test(through)
    ? parseIsoDay(through) : null;
  if (start === null || (frequency !== "once" && (end === null || end < start))) {
    throw new RangeError("Enter a valid first occurrence and repeat end date.");
  }
  if (frequency !== "once" && frequency !== "daily" && frequency !== "weekly" && frequency !== "monthly") {
    throw new RangeError("Choose once, daily, weekly, or monthly.");
  }
  if (frequency === "once") return [start];

  const firstDay = new Date(start);
  const dates: number[] = [];
  for (let index = 0; index <= 366; index++) {
    const date = occurrenceDate(firstDay, index, frequency);
    if (date > end!) return dates;
    if (index === 366) throw new RangeError("Create up to 366 copies per request.");
    dates.push(date);
  }
  return dates;
}

function occurrenceDate(first: Date, index: number, frequency: Exclude<Frequency, "once">) {
  if (frequency === "daily" || frequency === "weekly") {
    return first.getTime() + index * (frequency === "weekly" ? 7 : 1) * DAY_MS;
  }
  const year = first.getUTCFullYear();
  const month = first.getUTCMonth() + index;
  const monthEnd = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Date.UTC(year, month, Math.min(first.getUTCDate(), monthEnd));
}

export function copyTaskOccurrences(
  db: DatabaseSync,
  source: { id: string; project_id: string; start: string | null; end: string | null },
  dates: number[],
  userId: string,
) {
  const originalStart = parseIsoDay(source.start) ?? parseIsoDay(source.end);
  const originalEnd = parseIsoDay(source.end) ?? originalStart;
  const span = originalStart !== null && originalEnd !== null ? Math.max(0, originalEnd - originalStart) : 0;
  if (dates.some(date => date + span > Date.UTC(9999, 11, 31))) {
    throw new RangeError("Copies must finish within the supported date range.");
  }
  const insert = db.prepare(`
    INSERT INTO tasks (
      id, project_id, title, description, trade, assignee, assigned_worker_id, start, end, duration,
      progress, completion_percent, status, priority, wbs_item_id, is_milestone, work_package_id,
      company_id, site_id, supervisor_id, drawing_ref, drawing_id, evidence_required, evidence_type
    )
    SELECT ?, project_id, title, description, trade, assignee, assigned_worker_id, ?, ?, ?,
      0, 0, 'Not Started', priority, wbs_item_id, is_milestone, work_package_id,
      company_id, site_id, supervisor_id, drawing_ref, drawing_id, evidence_required, evidence_type
    FROM tasks WHERE id=? AND project_id=?
    ON CONFLICT(id) DO NOTHING
  `);
  const own = db.prepare("INSERT INTO record_owners (module, record_id, user_id) VALUES ('tasks', ?, ?)");
  const created: string[] = [];
  db.exec("SAVEPOINT copy_schedule_task");
  try {
    for (const date of dates) {
      if (date === originalStart) continue;
      const start = formatIsoDay(date);
      const end = formatIsoDay(date + span);
      const id = "repeat-" + createHash("sha256").update(source.id + ":" + start).digest("hex");
      if (insert.run(id, start, end, span / DAY_MS + 1, source.id, source.project_id).changes) {
        own.run(id, userId);
        created.push(id);
      }
    }
    db.exec("RELEASE copy_schedule_task");
  } catch (error) {
    db.exec("ROLLBACK TO copy_schedule_task; RELEASE copy_schedule_task");
    throw error;
  }
  return { created, skipped: dates.length - created.length };
}
