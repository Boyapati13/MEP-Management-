import { DatabaseSync } from 'node:sqlite';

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

function createsCycle(
  db: DatabaseSync,
  projectId: string,
  predecessorId: string,
  successorId: string,
  replacedId: string | null,
): boolean {
  const edges = db.prepare(`
    SELECT predecessor.id AS predecessor, successor.id AS successor
    FROM dependencies d
    JOIN tasks predecessor ON predecessor.project_id = d.project_id
      AND predecessor.id IN (d.predecessor_task_id, d.predecessor_id)
    JOIN tasks successor ON successor.project_id = d.project_id
      AND successor.id IN (d.task_id, d.successor_id)
    WHERE d.project_id = ? AND d.id IS NOT ?
  `).all(projectId, replacedId) as { predecessor: string; successor: string }[];

  const successors = new Map<string, string[]>();
  for (const edge of edges) {
    const next = successors.get(edge.predecessor) ?? [];
    next.push(edge.successor);
    successors.set(edge.predecessor, next);
  }

  const pending = [successorId];
  const visited = new Set(pending);
  while (pending.length) {
    const taskId = pending.pop()!;
    if (taskId === predecessorId) return true;
    for (const next of successors.get(taskId) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      pending.push(next);
    }
  }
  return false;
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
      if (createsCycle(db, projectId, predecessor, successor, dependencyId)) {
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
