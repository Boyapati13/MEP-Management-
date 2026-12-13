import { DatabaseSync } from "node:sqlite";

type DependencyFields = Record<string, unknown>;

export class TaskDependencyError extends Error {
  constructor(message: string, readonly status: 400 | 409 = 400) {
    super(message);
  }
}

function readTaskId(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new TaskDependencyError("Task IDs must be strings.");
  return value.trim() || null;
}

function normalizeTaskId(
  changes: DependencyFields,
  existing: DependencyFields | null,
  field: string,
  legacyField: string,
): string | null {
  const submitted = field in changes || legacyField in changes;
  const source = submitted ? changes : existing ?? {};
  const canonical = readTaskId(source[field]);
  const legacy = readTaskId(source[legacyField]);
  if (canonical && legacy && canonical !== legacy) {
    throw new TaskDependencyError("Conflicting task IDs. Select a single task for each end of the dependency.");
  }
  const id = canonical ?? legacy;
  if (submitted) {
    changes[field] = id;
    changes[legacyField] = null;
  }
  return id;
}

export function saveTaskDependency(
  db: DatabaseSync,
  projectId: string,
  changes: DependencyFields,
  dependencyId: string | null,
  write: () => void,
): void {
  if (dependencyId && !["task_id", "successor_id", "predecessor_task_id", "predecessor_id"].some(key => key in changes)) {
    write();
    return;
  }

  // Serialize the graph check with the write so simultaneous edits cannot create a cycle together.
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = dependencyId ? db.prepare(`
      SELECT task_id, successor_id, predecessor_task_id, predecessor_id
      FROM dependencies WHERE id=? AND project_id=?
    `).get(dependencyId, projectId) : null;
    if (dependencyId && !existing) {
      throw new TaskDependencyError("This dependency was removed. Refresh the schedule and try again.", 409);
    }

    const predecessor = normalizeTaskId(changes, existing ?? null, "predecessor_task_id", "predecessor_id");
    const successor = normalizeTaskId(changes, existing ?? null, "task_id", "successor_id");
    if (predecessor && !successor) throw new TaskDependencyError("Select the task that depends on the predecessor.");
    if (predecessor && predecessor === successor) throw new TaskDependencyError("A task cannot depend on itself.", 409);

    const projectTask = db.prepare("SELECT 1 FROM tasks WHERE id=? AND project_id=?");
    if ([predecessor, successor].some(id => id && !projectTask.get(id, projectId))) {
      throw new TaskDependencyError("Both tasks must belong to this project.");
    }

    if (predecessor && successor) {
      // UNION visits each task once, including when historical data already contains a loop.
      const wouldCycle = db.prepare(`
        WITH RECURSIVE reachable(id) AS (
          SELECT ?
          UNION
          SELECT next_task.id
          FROM reachable
          JOIN dependencies d ON d.project_id = ?
            AND (d.predecessor_task_id = reachable.id OR d.predecessor_id = reachable.id)
          JOIN tasks next_task ON next_task.project_id = d.project_id
            AND (next_task.id = d.task_id OR next_task.id = d.successor_id)
          WHERE d.id IS NOT ?
        )
        SELECT 1 FROM reachable WHERE id = ? LIMIT 1
      `).get(successor, projectId, dependencyId, predecessor);
      if (wouldCycle) {
        throw new TaskDependencyError("This link would create a circular dependency. Choose a different predecessor or successor.", 409);
      }
    }

    write();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
