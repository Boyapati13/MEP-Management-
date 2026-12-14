import { useEffect, useState, type FormEvent } from 'react';
import { useRealtimeRefresh } from '../hooks/useRealtimeRefresh';
import { tasksApi, workPackagesApi } from '../api';
import { TaskDetailModal } from './TaskDetailModal';
import { WorkPackageCommandCenterModal } from './WorkPackageCommandCenterModal';

interface AssignedPackage {
  id: string;
  code?: string;
  name: string;
  status?: string;
  discipline?: string;
  company_id?: string;
  site_id?: string;
  task_count?: number;
  task_avg_progress?: number;
}

interface PackageListProps {
  projectId: string;
  canManage?: boolean;
  onOpenProject?: () => void;
}

export function AssignedWorkPackages({ projectId, canManage, onOpenProject }: PackageListProps) {
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [taskPackage, setTaskPackage] = useState<AssignedPackage | null>(null);
  const [packages, setPackages] = useState<AssignedPackage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [task, setTask] = useState<any>(null);
  const [taskLoading, setTaskLoading] = useState(false);
  const [taskError, setTaskError] = useState(false);

  const refresh = () => setAttempt(value => value + 1);
  useRealtimeRefresh(refresh, { modules: ['work_packages', 'tasks'], projectId });

  async function createPackage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canManage || !projectId) return;
    const values = new FormData(event.currentTarget);
    const code = String(values.get('code') || '').trim();
    const name = String(values.get('name') || '').trim();
    const discipline = String(values.get('discipline') || '').trim();
    if (!name || !code || !discipline) {
      setSaveError('Enter the code, name and trade.');
      return;
    }
    if (packages.some(item => item.code?.toLowerCase() === code.toLowerCase())) {
      setSaveError('This code is already used on this project.');
      return;
    }
    setSaving(true);
    setSaveError('');
    try {
      await workPackagesApi.create({ project_id: projectId, name, code, discipline, status: 'Planned' });
      setCreating(false);
      refresh();
    } catch {
      setSaveError('Couldn’t save the work package. Check the details and retry.');
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(false);
    workPackagesApi.list({ project_id: projectId })
      .then(result => {
        if (!Array.isArray(result)) throw new Error('Invalid work packages');
        if (current) setPackages(result);
      })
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
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 id="assigned-work-heading" className="text-xl font-bold text-slate-900">Work Packages</h1>
        <div className="flex flex-wrap items-center gap-3 text-sm font-semibold">
          {onOpenProject && <button onClick={onOpenProject}>Project details</button>}
          <button onClick={refresh} disabled={loading}>Refresh</button>
          {canManage && !creating && <button disabled={loading || error} onClick={() => { setCreating(true); setSaveError(''); }}
            className="rounded-lg bg-blue-700 px-4 py-2 text-white disabled:opacity-50">New work package</button>}
        </div>
      </header>
      {creating && (
        <form onSubmit={createPackage} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-3">
            <label>Package code<input name="code" required maxLength={60} className="block w-full rounded border p-2" /></label>
            <label>Package name<input name="name" required maxLength={200} className="block w-full rounded border p-2" /></label>
            <label>Trade<input name="discipline" required maxLength={100} className="block w-full rounded border p-2" /></label>
          </div>
          {saveError && <p role="alert">{saveError}</p>}
          <button disabled={saving || loading || error} className="rounded-lg bg-blue-700 px-4 py-2 text-white">{saving ? 'Saving…' : 'Save package'}</button>
          <button type="button" disabled={saving} onClick={() => setCreating(false)} className="ml-4">Cancel</button>
        </form>
      )}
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
        <p role="status" className="text-sm text-slate-600">{onOpenProject ? 'No work packages on this project.' : 'No work packages assigned to you on this project.'}</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {packages.map(workPackage => (
            <li key={workPackage.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <button type="button" disabled={taskLoading} onClick={() => setSelectedId(workPackage.id)} className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600">
                <span className="break-all font-semibold text-slate-900">
                  {workPackage.code && <span className="mr-2 text-sm text-slate-600">{workPackage.code}</span>}
                  {workPackage.name}
                </span>
                <span className="flex flex-wrap gap-3 text-sm text-slate-600">
                  {workPackage.status && <span>{workPackage.status}</span>}
                  <span>{workPackage.task_count ?? 0} {workPackage.task_count === 1 ? 'task' : 'tasks'}</span>
                  <span>{Math.round(workPackage.task_avg_progress ?? 0)}%</span>
                </span>
              </button>
              {canManage && <button className="m-2 whitespace-nowrap rounded-lg border px-3 py-2 text-sm"
                onClick={() => setTaskPackage(workPackage)}>Add task</button>}
            </li>
          ))}
        </ul>
      )}
      {selectedId && <WorkPackageCommandCenterModal key={selectedId} workPackageId={selectedId} onClose={() => setSelectedId(null)} onOpenTask={openTask} />}
      {taskPackage && <TaskDetailModal open initialPackage={taskPackage} projectId={projectId}
        onClose={() => setTaskPackage(null)} onSaved={refresh} />}
      {task && <TaskDetailModal open task={task} projectId={projectId} onClose={() => setTask(null)} onSaved={() => { setTask(null); setAttempt(value => value + 1); }} />}
    </section>
  );
}
