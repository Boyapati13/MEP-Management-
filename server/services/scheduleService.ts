import { DatabaseSync } from "node:sqlite";

export const DAY_MS = 86400000;

export function parseIsoDay(val?: string | null): number | null {
  if (!val) return null;
  const m = String(val).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const ts = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(ts) || formatIsoDay(ts) !== m[0] ? null : ts;
}

export function formatIsoDay(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

/**
 * Computes inclusive calendar duration in days between two YYYY-MM-DD dates.
 */
export function computeTaskDurationDays(start?: string | null, end?: string | null): number {
  const s = parseIsoDay(start);
  const e = parseIsoDay(end);
  if (s === null || e === null) return 14;
  return Math.max(1, Math.round((e - s) / DAY_MS) + 1);
}

/**
 * Classifies an MEP task into a standard construction phase (1..5)
 * so Master Schedule dates follow realistic construction sequencing.
 */
export function classifyMepPhase(
  title: string,
  trade?: string | null
): { phaseOrder: number; startFrac: number; endFrac: number } {
  const text = `${title || ""} ${trade || ""}`.toLowerCase();

  if (/(handover|as-built|as built|o&m|certificate|snag|completion|other items|operational installation)/.test(text)) {
    return { phaseOrder: 5, startFrac: 0.85, endFrac: 1.0 };
  }
  if (/(pressure test|testing|balancing|commission|megger|flushing|chlorination|inspection)/.test(text)) {
    return { phaseOrder: 4, startFrac: 0.68, endFrac: 0.92 };
  }
  if (/(panel|board|ups|generator|chiller|ahu|fcu|pump|fixture|tap|bib tap|lighting|luminaire|socket|accessory|access control|cctv|fire alarm|elv|second fix|2nd fix|termination)/.test(text)) {
    return { phaseOrder: 3, startFrac: 0.42, endFrac: 0.78 };
  }
  if (/(buried|underground|containment|tray|trunking|basket|submittal|design|drawing|mobilis|prelim|builders work|sleeve|core)/.test(text)) {
    return { phaseOrder: 1, startFrac: 0.0, endFrac: 0.32 };
  }
  // Default: Phase 2 — First Fix / Main Pipework, Ductwork & Cabling
  return { phaseOrder: 2, startFrac: 0.16, endFrac: 0.58 };
}

export function proposeTaskDates(
  projectStart: string | null | undefined,
  projectEnd: string | null | undefined,
  title: string,
  trade: string | null,
) {
  const firstDay = parseIsoDay(projectStart);
  const lastDay = parseIsoDay(projectEnd);
  if (firstDay === null || lastDay === null || lastDay < firstDay) return null;

  const span = (lastDay - firstDay) / DAY_MS;
  const phase = classifyMepPhase(title, trade);
  const start = formatIsoDay(firstDay + Math.round(phase.startFrac * span) * DAY_MS);
  const end = formatIsoDay(firstDay + Math.round(phase.endFrac * span) * DAY_MS);
  return { start, end, duration: computeTaskDurationDays(start, end) };
}

export class ScheduleWindowError extends Error {}

type ScheduleTask = {
  id: string;
  title: string | null;
  trade: string | null;
  start: string | null;
  end: string | null;
  forecast_start_date: string | null;
  forecast_end_date: string | null;
  duration: string | number | null;
  is_milestone: number | null;
};

/** Recalculates planned dates for unstarted tasks within the recorded project window. */
export function resequenceProjectSchedule(
  db: DatabaseSync,
  projectId: string,
) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const project = db.prepare("SELECT start_date, end_date FROM projects WHERE id=?").get(projectId) as
      { start_date: string | null; end_date: string | null } | undefined;
    const projectStart = parseIsoDay(project?.start_date);
    const projectEnd = parseIsoDay(project?.end_date);
    if (projectStart === null || projectEnd === null || projectEnd < projectStart) {
      throw new ScheduleWindowError("Set a valid project start and end date before sequencing the schedule.");
    }
    const tasks = db.prepare(`
      SELECT * FROM tasks
      WHERE project_id=? AND COALESCE(progress, 0)<=0 AND COALESCE(completion_percent, 0)<=0
        AND NULLIF(TRIM(actual_start_date), '') IS NULL AND NULLIF(TRIM(actual_end_date), '') IS NULL
        AND COALESCE(is_summary, 0)=0
        AND LOWER(COALESCE(NULLIF(TRIM(status), ''), 'not started'))
          IN ('not started', 'pending', 'planned', 'draft', 'ready to start')
      ORDER BY rowid
    `).all(projectId) as ScheduleTask[];
    const buckets = new Map<number, { startFrac: number; endFrac: number; tasks: ScheduleTask[] }>();
    for (const task of tasks) {
      const { phaseOrder, startFrac, endFrac } = classifyMepPhase(task.title ?? "", task.trade);
      const bucket = buckets.get(phaseOrder) ?? { startFrac, endFrac, tasks: [] };
      bucket.tasks.push(task);
      buckets.set(phaseOrder, bucket);
    }

    const update = db.prepare(`
      UPDATE tasks SET start=?, end=?, forecast_start_date=?, forecast_end_date=?, duration=?
      WHERE id=? AND project_id=? RETURNING *
    `);
    const spanDays = (projectEnd - projectStart) / DAY_MS;
    const updatedTasks = [];
    for (const bucket of buckets.values()) {
      const firstDay = Math.round(bucket.startFrac * spanDays);
      const lastDay = Math.round(bucket.endFrac * spanDays);
      const phaseDays = lastDay - firstDay;
      const step = bucket.tasks.length > 1 ? Math.floor(phaseDays * 0.6 / (bucket.tasks.length - 1)) : 0;
      const durationDays = Math.max(1, Math.round((phaseDays + 1) * 0.55));
      bucket.tasks.sort((a, b) => (a.title ?? "").localeCompare(b.title ?? "", undefined, { numeric: true }));
      bucket.tasks.forEach((task, index) => {
        const startDay = firstDay + index * step;
        const endDay = task.is_milestone ? startDay : Math.min(lastDay, startDay + durationDays - 1);
        const start = formatIsoDay(projectStart + startDay * DAY_MS);
        const end = formatIsoDay(projectStart + endDay * DAY_MS);
        const duration = endDay - startDay + 1;
        if (task.start === start && task.end === end && task.forecast_start_date === start
          && task.forecast_end_date === end && Number(task.duration) === duration) return;
        const row = update.get(start, end, start, end, duration, task.id, projectId);
        if (row) updatedTasks.push(row);
      });
    }
    db.exec("COMMIT");
    return { updatedCount: updatedTasks.length, tasks: updatedTasks };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
