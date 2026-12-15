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
    const plan=new Map<string,{task:ScheduleTask;day:number;length:number}>();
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
        plan.set(task.id,{task,day:startDay,length:endDay-startDay+1});
      });
    }
    const links=db.prepare(`SELECT p.id source,t.id target,d.dependency_type kind,
      COALESCE(NULLIF(p.actual_end_date,''),NULLIF(p.forecast_end_date,''),p.end) finish,
      COALESCE(NULLIF(p.actual_start_date,''),NULLIF(p.forecast_start_date,''),p.start) beginning
      FROM dependencies d JOIN tasks p ON p.project_id=d.project_id AND p.id IN (d.predecessor_id,d.predecessor_task_id)
      JOIN tasks t ON t.project_id=d.project_id AND t.id IN (d.successor_id,d.task_id)
      WHERE d.project_id=? AND LOWER(COALESCE(d.status,'')) NOT IN ('cancelled','canceled')`).all(projectId);
    const incoming=new Map<string,number>(),outgoing=new Map<string,typeof links>();
    const constrain=(edge:typeof links[number])=>{
      const next=plan.get(String(edge.target))!;
      const prev=plan.get(String(edge.source));
      const kind=String(edge.kind||'FS').toUpperCase().replace(/[^A-Z]/g,'').replace(/FINISH/g,'F').replace(/START/g,'S').replace('TO','');
      if(!['FS','SS','FF','SF'].includes(kind))throw new ScheduleWindowError('Check dependency type for '+next.task.title);
      const finish=kind[0]==='F';
      const fixed=parseIsoDay(String(finish?edge.finish:edge.beginning));
      if(!prev && fixed===null)throw new ScheduleWindowError('Set predecessor dates for '+next.task.title);
      const anchor=prev?prev.day+(finish?prev.length-1:0):(fixed!-projectStart)/DAY_MS;
      next.day=Math.max(next.day,anchor+(kind==='FS'?1:0)-(kind[1]==='F'?next.length-1:0));
      if(next.day+next.length-1>spanDays)throw new ScheduleWindowError('Dependency exceeds project end for '+next.task.title+'. Review dates.');
    };
    for(const edge of links){
      const source=String(edge.source),target=String(edge.target);
      if(!plan.has(target))continue;
      if(!plan.has(source)){constrain(edge);continue}
      incoming.set(target,(incoming.get(target)||0)+1);
      const list=outgoing.get(source)||[];list.push(edge);outgoing.set(source,list);
    }
    const ready=[...plan.keys()].filter(id=>!incoming.has(id));
    for(const id of ready){
      for(const edge of outgoing.get(id)||[]){
        constrain(edge);
        const target=String(edge.target),left=incoming.get(target)!-1;
        incoming.set(target,left);if(!left)ready.push(target);
      }
    }
    if(ready.length!==plan.size)throw new ScheduleWindowError('Resolve the dependency cycle first.');
    for(const {task,day,length} of plan.values()){
      const start=formatIsoDay(projectStart+day*DAY_MS),end=formatIsoDay(projectStart+(day+length-1)*DAY_MS);
      if(task.start===start && task.end===end && task.forecast_start_date===start &&
        task.forecast_end_date===end && Number(task.duration)===length)continue;
      const row=update.get(start,end,start,end,length,task.id,projectId);
      if(row)updatedTasks.push(row);
    }
    db.exec("COMMIT");
    return { updatedCount: updatedTasks.length, tasks: updatedTasks };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
