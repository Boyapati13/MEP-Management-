import React from 'react';
import {actionable,deadline as due,complete as completed} from '../workPriorities';
import {useWorkDay} from './WorkFilters';

type Task = { id:string; trade?: string; status?: string; title?: string; progress?: number; end?: string; end_date?: string };

export function ProjectBrief({ project, tasks, onTask, onTasks, onStructure, onCosts }: {
  project: { open_rfis?: number; open_snags?: number; start_date?: string; end_date?: string };
  tasks: Task[];
  onTasks: (list:'Open'|'Overdue') => void;
  onTask:(id:string)=>void;
  onStructure: () => void;
  onCosts?: () => void;
}) {
  const groups = new Map<string, {count:number; done:number}>();
  const today=useWorkDay();
  const open=tasks.filter(actionable);
  const overdue = open.filter(task => due(task) && due(task) < today);
  const upcoming = open.filter(due).sort((a,b) => due(a).localeCompare(due(b))).slice(0,6);
  for (const task of tasks) {
    const trade = task.trade || 'Unassigned';
    const group = groups.get(trade) || {count:0,done:0};
    group.count++;
    if (completed(task)) group.done++;
    groups.set(trade, group);
  }

  return <section className="space-y-4">
    <div className="ops-stats">
      <button onClick={()=>onTasks('Open')}>Open tasks<strong>{open.length}</strong></button>
      <button onClick={()=>onTasks('Overdue')}>Overdue<strong className={overdue.length ? 'text-rose-600' : ''}>{overdue.length}</strong></button>
      <div>Open RFIs<strong>{project.open_rfis ?? '—'}</strong></div>
      <div>Open snags<strong>{project.open_snags ?? '—'}</strong></div>
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <article className="ops-panel">
        <header>Completed by trade<button onClick={onStructure}>Hierarchy →</button></header>
        {!tasks.length && <p>No tasks assigned</p>}
        {Array.from(groups, ([trade,{count,done}]) => <div key={trade} className="py-3">
          <div className="flex justify-between gap-2 mb-2"><span>{trade}</span><b>{done} / {count}</b></div>
          <div className="ops-track"><i style={{width: done/count*100+'%'}} /></div>
        </div>)}
      </article>
      <article className="ops-panel">
        <header>Next deadlines<button onClick={()=>onTasks('Open')}>Tasks →</button></header>
        {!upcoming.length && <p>No open deadlines</p>}
        {upcoming.map((task,i) => <p key={i} className="flex justify-between gap-3">
          <button className="text-left hover:underline" onClick={()=>onTask(task.id)}>{task.title}</button><time className={due(task)<today?'text-rose-600':''}>{due(task)}</time>
        </p>)}
      </article>
    </div>
    {onCosts && <button className="ops-tab" onClick={onCosts}>BOQ &amp; Costs →</button>}
  </section>;
}
