import { useEffect, useState } from 'react';
import { tasksApi, workPackagesApi } from '../api';
import { TaskDetailModal } from './TaskDetailModal';
import { WorkPackageCommandCenterModal } from './WorkPackageCommandCenterModal';

interface AssignedPackage {
  id: string;
  code?: string;
  name: string;
  status?: string;
  task_count?: number;
  task_avg_progress?: number;
}

export function AssignedWorkPackages({ projectId }: { projectId: string }) {
  const [packages, setPackages] = useState<AssignedPackage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [task, setTask] = useState<any>(null);
  const [taskLoading, setTaskLoading] = useState(false);
  const [taskError, setTaskError] = useState(false);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(false);
    workPackagesApi.list({ project_id: projectId })
      .then(result => { if (current) setPackages(result); })
      .catch(() => { if (current) setError(true); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [projectId, attempt]);

  async function openTask(id: string) {
    setSelectedId(null);
    setTaskError(false);
    setTaskLoading(true);
    try {
      setTask(await tasksApi.get(id));
    } catch {
      setTaskError(true);
    } finally {
      setTaskLoading(false);
    }
  }

  return (
    <section aria-labelledby="assigned-work-heading" className="space-y-4">
      <h1 id="assigned-work-heading" className="text-xl font-bold text-slate-900">Work packages</h1>
      {taskLoading && <p role="status" className="text-sm text-slate-600">Opening task…</p>}
      {taskError && <p role="alert" className="text-sm text-slate-700">Couldn’t open the task. Reopen the work package to try again.</p>}
      {loading ? (
        <p role="status" className="text-sm text-slate-600">Loading work packages…</p>
      ) : error ? (
        <div className="flex items-center gap-3 text-sm text-slate-700">
          <p role="alert">Couldn’t load your work packages.</p>
          <button type="button" className="font-semibold text-blue-700 underline" onClick={() => setAttempt(value => value + 1)}>Retry</button>
        </div>
      ) : packages.length === 0 ? (
        <p role="status" className="text-sm text-slate-600">No work packages assigned to you on this project.</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {packages.map(workPackage => (
            <li key={workPackage.id}>
              <button type="button" disabled={taskLoading} onClick={() => setSelectedId(workPackage.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600">
                <span className="font-semibold text-slate-900">
                  {workPackage.code && <span className="mr-2 text-sm text-slate-600">{workPackage.code}</span>}
                  {workPackage.name}
                </span>
                <span className="flex flex-wrap gap-3 text-sm text-slate-600">
                  {workPackage.status && <span>{workPackage.status}</span>}
                  <span>{workPackage.task_count ?? 0} tasks</span>
                  <span>{Math.round(workPackage.task_avg_progress ?? 0)}%</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selectedId && <WorkPackageCommandCenterModal key={selectedId} workPackageId={selectedId} onClose={() => setSelectedId(null)} onOpenTask={openTask} />}
      {task && <TaskDetailModal open task={task} projectId={projectId} onClose={() => setTask(null)} onSaved={() => { setTask(null); setAttempt(value => value + 1); }} />}
    </section>
  );
}
