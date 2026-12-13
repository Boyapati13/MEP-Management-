import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { proposeTaskDates } from "./scheduleService";

type BoqTaskSource = {
  id: string;
  item_number: string | null;
  description: string;
  specification: string | null;
  discipline: string | null;
  system: string | null;
};

export function createMissingBoqTasks(db: DatabaseSync, projectId: string, documentId: string | null = null) {
  db.exec("SAVEPOINT create_boq_tasks");
  try {
    const project = db.prepare("SELECT start_date, end_date FROM projects WHERE id=?").get(projectId) as
      { start_date: string | null; end_date: string | null } | undefined;
    const items = db.prepare(`
      SELECT id, item_number, description, specification, discipline, system
      FROM boq_items
      WHERE project_id=? AND (? IS NULL OR source_document_id=?)
      ORDER BY rowid
    `).all(projectId, documentId, documentId) as BoqTaskSource[];
    const linkedIds = new Set(db.prepare(
      "SELECT boq_item_id FROM tasks WHERE project_id=? AND boq_item_id IS NOT NULL"
    ).all(projectId).map((row) => row.boq_item_id));
    const packages = db.prepare("SELECT id, discipline FROM work_packages WHERE project_id=?").all(projectId) as
      { id: string; discipline: string }[];

    const insert = db.prepare(`
      INSERT INTO tasks (
        id, project_id, title, description, trade, start, end, duration,
        progress, completion_percent, status, priority, work_package_id, boq_ref, boq_item_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'Not Started', 'Medium', ?, ?, ?)
    `);
    let created = 0;
    let unscheduled = 0;
    for (const item of items) {
      if (linkedIds.has(item.id)) continue;
      const code = item.item_number?.trim() || null;
      const title = code ? `[${code}] ${item.description}` : item.description;
      const description = [...new Set([item.description, item.specification?.trim()].filter(Boolean))].join("\n\n");
      const discipline = item.discipline?.trim() || null;
      const matchingPackages = discipline ? packages.filter(
        (pkg) => pkg.discipline.trim().toLowerCase() === discipline.toLowerCase()
      ) : [];
      const dates = proposeTaskDates(project?.start_date, project?.end_date, `${item.description} ${item.system ?? ""}`, discipline);
      insert.run(
        randomUUID(), projectId, title, description, discipline, dates?.start ?? null,
        dates?.end ?? null, dates?.duration ?? null, matchingPackages.length === 1 ? matchingPackages[0].id : null,
        code, item.id
      );
      created++;
      if (!dates) unscheduled++;
    }

    db.exec("RELEASE create_boq_tasks");
    return { total: items.length, created, alreadyLinked: items.length - created, unscheduled };
  } catch (error) {
    db.exec("ROLLBACK TO create_boq_tasks; RELEASE create_boq_tasks");
    throw error;
  }
}
