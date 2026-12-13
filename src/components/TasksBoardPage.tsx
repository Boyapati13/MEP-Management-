/**
 * TasksBoardPage — Professional MEP Construction Task Board
 * Kanban + List hybrid · BOQ workflow · Unified action controls
 * 15-year senior FE standard: clean, purposeful, zero redundancy
 */
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  Plus, RefreshCw, Search, Filter, CheckCircle2, Clock3, AlertOctagon,
  CircleDot, Camera, Edit3, Trash2, X, Upload, Eye, ChevronDown, ChevronRight,
  LayoutGrid, List, ArrowRight, Check, Calendar, User, Building2,
  Hash, Shield, Image as ImageIcon, MoreHorizontal, Move, ZoomIn,
  TrendingUp, Target, Activity, Layers, Download, FileText, GanttChartSquare, Sparkles
} from 'lucide-react';
import { api, tasksApi, projectsApi } from '../api';
import { TaskDetailModal } from './TaskDetailModal';
import { CompleteTaskModal } from './CompleteTaskModal';
import { CalendarProgrammeView } from './CalendarProgrammeView';

// ─── Types ────────────────────────────────────────────────────────────────────
type TaskStatus = 'Not Started' | 'In Progress' | 'Completed' | 'Blocked';
type ViewMode = 'gantt' | 'kanban' | 'list' | 'calendar';

interface Task {
  id: string;
  title: string;
  description?: string;
  trade?: string;
  priority?: string;
  status: TaskStatus;
  progress: number;
  wbs_code?: string;
  boq_ref?: string;
  boq_item_id?: string;
  boq_item_number?: string;
  boq_unit?: string;
  boq_quantity?: number;
  boq_installed_qty?: number;
  boq_discipline?: string;
  boq_system?: string;
  drawing_ref?: string;
  start?: string;
  end?: string;
  baseline_start_date?: string;
  baseline_end_date?: string;
  duration?: number;
  actual_end_date?: string;
  site_id?: string;
  site_name?: string;
  work_package_id?: string;
  work_package_code?: string;
  work_package_name?: string;
  company_name?: string;
  supervisor_name?: string;
  worker_name?: string;
  evidence_url?: string;
  evidence_notes?: string;
  evidence_required?: number;
  project_id?: string;
}

// ─── Status Config ─────────────────────────────────────────────────────────────
const STATUSES: { id: TaskStatus; label: string; icon: React.ComponentType<any>; accent: string; bg: string; border: string; text: string; dot: string }[] = [
  { id: 'Not Started', label: 'Not Started', icon: CircleDot, accent: 'bg-slate-600', bg: 'bg-slate-50/80 dark:bg-slate-900/80', border: 'border-slate-200 dark:border-slate-800', text: 'text-slate-700 dark:text-slate-300', dot: 'bg-slate-400' },
  { id: 'In Progress', label: 'In Progress', icon: Clock3, accent: 'bg-blue-600', bg: 'bg-blue-50/80 dark:bg-slate-900/80', border: 'border-blue-200 dark:border-slate-800', text: 'text-blue-700 dark:text-blue-300', dot: 'bg-blue-500' },
  { id: 'Completed', label: 'Completed', icon: CheckCircle2, accent: 'bg-emerald-600', bg: 'bg-emerald-50/80 dark:bg-slate-900/80', border: 'border-emerald-200 dark:border-slate-800', text: 'text-emerald-700 dark:text-emerald-300', dot: 'bg-emerald-500' },
  { id: 'Blocked', label: 'Blocked', icon: AlertOctagon, accent: 'bg-red-600', bg: 'bg-red-50/80 dark:bg-slate-900/80', border: 'border-red-200 dark:border-slate-800', text: 'text-red-700 dark:text-red-300', dot: 'bg-red-500' },
];

const PRIORITY_PILL: Record<string, string> = {
  Critical: 'bg-red-100 text-red-800 border border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800/60',
  High: 'bg-orange-100 text-orange-800 border border-orange-200 dark:bg-orange-950/60 dark:text-orange-300 dark:border-orange-800/60',
  Medium: 'bg-yellow-100 text-yellow-700 border border-yellow-200 dark:bg-yellow-950/60 dark:text-yellow-300 dark:border-yellow-800/60',
  Low: 'bg-gray-100 text-gray-600 border border-gray-200 dark:bg-slate-700 dark:text-slate-300 dark:border-slate-600',
};

const TRADE_PILL: Record<string, string> = {
  Electrical: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 dark:border dark:border-amber-800/60',
  HVAC: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 dark:border dark:border-sky-800/60',
  Plumbing: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border dark:border-cyan-800/60',
  'Fire Fighting': 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 dark:border dark:border-rose-800/60',
  ELV: 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 dark:border dark:border-violet-800/60',
};

function fmtDate(d?: string) {
  if (!d) return null;
  try { return new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: '2-digit', month: 'short' }); }
  catch { return d; }
}

function cn(...c: (string | false | null | undefined)[]) { return c.filter(Boolean).join(' '); }

// ─── Compact KPI Strip ─────────────────────────────────────────────────────────
function KpiStrip({ tasks }: { tasks: Task[] }) {
  const total = tasks.length;
  const done = tasks.filter(t => t.status === 'Completed').length;
  const wip = tasks.filter(t => t.status === 'In Progress').length;
  const blocked = tasks.filter(t => t.status === 'Blocked').length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const withPhoto = tasks.filter(t => t.evidence_url).length;

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 bg-white dark:bg-slate-850 dark:bg-slate-900/80 rounded-xl border border-gray-100 dark:border-slate-800 shadow-sm overflow-hidden divide-y divide-gray-100 dark:divide-slate-800 sm:divide-y-0 sm:divide-x divide-gray-100 dark:divide-slate-800">
      {[
        { label: 'Total', val: total, cls: 'text-gray-900 dark:text-slate-100', bar: 'bg-gray-200' },
        { label: 'Done', val: done, cls: 'text-emerald-700 dark:text-emerald-400', bar: 'bg-emerald-500' },
        { label: 'In Progress', val: wip, cls: 'text-blue-700 dark:text-blue-400', bar: 'bg-blue-500' },
        { label: 'Blocked', val: blocked, cls: 'text-red-700 dark:text-red-400', bar: 'bg-red-500' },
        { label: 'With Photo', val: withPhoto, cls: 'text-indigo-700 dark:text-indigo-400', bar: 'bg-indigo-500' },
      ].map((k) => (
        <div key={k.label} className="px-3.5 py-2.5 sm:px-4 sm:py-3">
          <div className={cn('text-lg sm:text-xl font-bold tabular-nums', k.cls)}>{k.val}</div>
          <div className="text-[10px] font-semibold text-gray-400 dark:text-slate-400 uppercase tracking-wider mt-0.5">{k.label}</div>
        </div>
      ))}
      <div className="px-3.5 py-2.5 sm:px-4 sm:py-3 col-span-2 sm:col-span-1">
        <div className="flex items-center justify-between mb-1">
          <span className="text-[10px] font-semibold text-gray-400 dark:text-slate-400 uppercase tracking-wider">Progress</span>
          <span className="text-sm font-bold text-gray-900 dark:text-slate-100">{pct}%</span>
        </div>
        <div className="w-full bg-gray-100 dark:bg-slate-800 rounded-full h-1.5">
          <div className="h-1.5 bg-emerald-500 rounded-full transition-all duration-700" style={{ width: `${pct}%` }} />
        </div>
      </div>
    </div>
  );
}

// ─── Task Card (Kanban) ────────────────────────────────────────────────────────
function TaskCard({
  task, onEdit, onDelete, onMoveStatus, onComplete, onViewPhoto
}: {
  task: Task;
  onEdit: (t: Task) => void;
  onDelete: (t: Task) => void;
  onMoveStatus: (t: Task, s: TaskStatus) => void;
  onComplete: (t: Task) => void;
  onViewPhoto: (t: Task) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function close(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const isDone = task.status === 'Completed';
  const statusCfg = STATUSES.find(s => s.id === task.status)!;
  const nextStatuses = STATUSES.filter(s => s.id !== task.status);

  return (
    <div className={cn(
      'bg-white dark:bg-slate-800/95 rounded-xl border shadow-xs hover:shadow-md transition-all p-4 group relative',
      isDone ? 'border-emerald-300 dark:border-emerald-800/60' : 'border-gray-100 dark:border-slate-700/80'
    )}>
      {/* Top row: WBS + priority + trade */}
      <div className="flex items-start justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {task.wbs_code && (
            <span className="text-[10px] font-mono font-bold bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-slate-200 px-1.5 py-0.5 rounded">
              {task.wbs_code}
            </span>
          )}
          {task.trade && (
            <span className={cn('text-[10px] font-bold px-1.5 py-0.5 rounded', TRADE_PILL[task.trade] || 'bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-300')}>
              {task.trade}
            </span>
          )}
          {task.priority && task.priority !== 'Medium' && (
            <span className={cn('text-[10px] font-bold px-1.5 py-0.5 rounded', PRIORITY_PILL[task.priority])}>
              {task.priority}
            </span>
          )}
        </div>

        {/* Action Menu */}
        <div className="relative flex-shrink-0" ref={menuRef}>
          <button
            onClick={() => setMenuOpen(v => !v)}
            className="p-1 text-gray-300 dark:text-slate-500 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 rounded-lg transition-colors opacity-0 group-hover:opacity-100"
          >
            <MoreHorizontal size={14} />
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-7 z-20 bg-white dark:bg-slate-800 rounded-xl border border-gray-100 dark:border-slate-700 shadow-xl py-1 min-w-[160px]">
              <button
                onClick={() => { setMenuOpen(false); onEdit(task); }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors"
              >
                <Edit3 size={13} className="text-blue-500" /> Edit Details
              </button>

              {!isDone && (
                <button
                  onClick={() => { setMenuOpen(false); onComplete(task); }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors"
                >
                  <Camera size={13} className="text-emerald-600" /> Mark Done + Photo
                </button>
              )}

              {task.evidence_url && (
                <button
                  onClick={() => { setMenuOpen(false); onViewPhoto(task); }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors"
                >
                  <ZoomIn size={13} className="text-indigo-500" /> View Evidence
                </button>
              )}

              <div className="border-t border-gray-100 dark:border-slate-700 my-1" />
              <div className="px-3 py-1">
                <p className="text-[10px] text-gray-400 dark:text-slate-400 font-semibold uppercase tracking-wider mb-1">Move to</p>
              </div>
              {nextStatuses.map(s => (
                <button
                  key={s.id}
                  onClick={() => { setMenuOpen(false); onMoveStatus(task, s.id); }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors"
                >
                  <span className={cn('w-2 h-2 rounded-full flex-shrink-0', s.dot)} />
                  {s.label}
                </button>
              ))}

              <div className="border-t border-gray-100 dark:border-slate-700 my-1" />
              <button
                onClick={() => { setMenuOpen(false); onDelete(task); }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
              >
                <Trash2 size={13} /> Delete Task
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Title */}
      <h3 className={cn(
        'text-sm font-semibold leading-snug mb-2 cursor-pointer transition-colors',
        isDone ? 'text-slate-900 dark:text-slate-100 hover:text-emerald-500' : 'text-slate-900 dark:text-slate-100 hover:text-blue-500'
      )} onClick={() => onEdit(task)}>
        {task.title}
      </h3>

      {/* Progress bar */}
      {!isDone && (
        <div className="mb-3">
          <div className="flex items-center justify-between text-[10px] text-gray-400 font-medium mb-1">
            <span>Progress</span>
            <span className="text-gray-700 font-bold">{task.progress || 0}%</span>
          </div>
          <div className="h-1 bg-gray-100 rounded-full overflow-hidden">
            <div
              className="h-1 bg-blue-500 rounded-full transition-all duration-500"
              style={{ width: `${Math.min(task.progress || 0, 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Evidence thumbnail (if done + photo) */}
      {isDone && task.evidence_url && (
        <button
          onClick={() => onViewPhoto(task)}
          className="w-full mb-3 rounded-lg overflow-hidden border border-emerald-200 relative group/thumb h-24 bg-gray-900"
        >
          <img src={task.evidence_url} alt="" className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-300" />
          <div className="absolute inset-0 bg-emerald-900/40 flex items-center justify-center opacity-0 group-hover/thumb:opacity-100 transition-opacity">
            <ZoomIn size={18} className="text-white" />
          </div>
          <span className="absolute bottom-1 left-1 text-[9px] bg-emerald-600 text-white px-1.5 py-0.5 rounded font-bold flex items-center gap-0.5">
            <Check size={9} /> Verified
          </span>
        </button>
      )}

      {/* Footer meta */}
      <div className="flex items-center justify-between text-[10px] text-gray-400 mt-1">
        <div className="flex items-center gap-2 flex-wrap">
          {task.site_name && (
            <span className="flex items-center gap-0.5"><Building2 size={9} className="text-gray-400" />{task.site_name}</span>
          )}
          {task.boq_ref && (
            <span className="flex items-center gap-0.5 font-mono"><Hash size={9} />{task.boq_ref.replace('BOQ-2618-', '')}</span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {task.end && (
            <span className={cn(
              'flex items-center gap-0.5',
              !isDone && new Date(task.end) < new Date() ? 'text-red-500 font-bold' : ''
            )}>
              <Calendar size={9} />
              {fmtDate(task.end)}
            </span>
          )}
          {isDone && !task.evidence_url && (
            <button
              onClick={() => onComplete(task)}
              className="text-[9px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded font-bold hover:bg-amber-200 transition-colors border border-amber-200"
            >
              + Photo
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Kanban Column ─────────────────────────────────────────────────────────────
function KanbanColumn({
  status, tasks, onEdit, onDelete, onMoveStatus, onComplete, onViewPhoto, onAddTask
}: {
  status: typeof STATUSES[0];
  tasks: Task[];
  onEdit: (t: Task) => void;
  onDelete: (t: Task) => void;
  onMoveStatus: (t: Task, s: TaskStatus) => void;
  onComplete: (t: Task) => void;
  onViewPhoto: (t: Task) => void;
  onAddTask: () => void;
}) {
  const StatusIcon = status.icon;

  return (
    <div className="flex flex-col min-w-[280px] max-w-xs flex-1">
      {/* Column Header */}
      <div className={cn('rounded-t-xl px-4 py-3 flex items-center justify-between', status.accent)}>
        <div className="flex items-center gap-2">
          <StatusIcon size={15} className="text-white" />
          <span className="text-xs font-bold text-white uppercase tracking-wide">{status.label}</span>
        </div>
        <span className="text-xs font-bold bg-white/20 text-white px-2 py-0.5 rounded-full">{tasks.length}</span>
      </div>

      {/* Task Cards */}
      <div className={cn('rounded-b-xl border border-t-0 p-2 space-y-2 flex-1 min-h-[80px] overflow-y-auto max-h-[calc(100vh-320px)]', status.border, status.bg)}>
        {tasks.map(t => (
          <TaskCard
            key={t.id}
            task={t}
            onEdit={onEdit}
            onDelete={onDelete}
            onMoveStatus={onMoveStatus}
            onComplete={onComplete}
            onViewPhoto={onViewPhoto}
          />
        ))}
        {tasks.length === 0 && (
          <div className="py-8 text-center text-xs text-gray-400 dark:text-slate-500">
            <div className="w-8 h-8 rounded-full bg-gray-100 dark:bg-slate-800 flex items-center justify-center mx-auto mb-2">
              <StatusIcon size={14} className="text-gray-300 dark:text-slate-600" />
            </div>
            No tasks
          </div>
        )}
      </div>

      {/* Quick Add */}
      {status.id === 'Not Started' && (
        <button
          onClick={onAddTask}
          className="mt-2 w-full py-2.5 rounded-xl border border-dashed border-gray-200 dark:border-slate-800 text-xs font-semibold text-gray-400 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-200 hover:border-gray-400 dark:hover:border-slate-600 hover:bg-gray-50 dark:hover:bg-slate-800/80 transition-all flex items-center justify-center gap-1.5"
        >
          <Plus size={13} /> Add Task
        </button>
      )}
    </div>
  );
}

// ─── List Row ─────────────────────────────────────────────────────────────────
function ListRow({
  task, onEdit, onDelete, onMoveStatus, onComplete, onViewPhoto
}: {
  task: Task;
  onEdit: (t: Task) => void;
  onDelete: (t: Task) => void;
  onMoveStatus: (t: Task, s: TaskStatus) => void;
  onComplete: (t: Task) => void;
  onViewPhoto: (t: Task) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [expandedDesc, setExpandedDesc] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const isDone = task.status === 'Completed';
  const statusCfg = STATUSES.find(s => s.id === task.status)!;
  const isOverdue = !isDone && task.end && new Date(task.end) < new Date();

  const boqItemNum = task.boq_item_number || task.title.match(/^\[(.*?)\]/)?.[1] || task.boq_ref;
  const cleanTitle = task.title.replace(/^\[.*?\]\s*/, '');

  useEffect(() => {
    if (!menuOpen) return;
    function close(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  return (
    <tr className={cn(
      'group hover:bg-gray-50/80 dark:hover:bg-slate-800/60 transition-colors border-b border-gray-100 dark:border-slate-800/80',
      isDone && 'bg-emerald-50/30 dark:bg-emerald-950/20'
    )}>
      {/* Status indicator */}
      <td className="pl-4 pr-1 py-3 w-2 align-top">
        <span className={cn('w-2 h-2 rounded-full inline-block mt-1', statusCfg.dot)} />
      </td>

      {/* BOQ Item Number */}
      <td className="py-3 pr-3 align-top whitespace-nowrap">
        {boqItemNum ? (
          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/80 px-2 py-0.5 rounded-md">
            <Hash size={10} className="text-amber-500" />
            {boqItemNum}
          </span>
        ) : (
          <span className="text-[11px] text-gray-300 dark:text-slate-600 font-mono">—</span>
        )}
      </td>

      {/* Task Scope & Full Tender Specification */}
      <td className="py-3 pr-4 max-w-[340px] align-top">
        <div className="flex items-center gap-1.5 flex-wrap">
          {task.wbs_code && (
            <span className="text-[10px] font-mono font-bold text-gray-400 dark:text-slate-500">{task.wbs_code}</span>
          )}
          <button
            onClick={() => onEdit(task)}
            className={cn(
              'text-xs font-semibold text-left transition-colors leading-snug',
              isDone ? 'text-slate-700 dark:text-slate-300 hover:text-emerald-500' : 'text-gray-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400'
            )}
          >
            {cleanTitle}
          </button>
        </div>
        {task.description && (
          <div className="mt-1">
            <p className={cn(
              'text-[11px] text-slate-500 dark:text-slate-400 font-normal leading-relaxed',
              !expandedDesc && 'line-clamp-2'
            )}>
              {task.description}
            </p>
            {task.description.length > 90 && (
              <button
                type="button"
                onClick={() => setExpandedDesc(!expandedDesc)}
                className="text-[10px] text-blue-600 dark:text-blue-400 hover:underline mt-0.5 font-medium inline-block"
              >
                {expandedDesc ? 'Show less' : 'View full specification'}
              </button>
            )}
          </div>
        )}
      </td>

      {/* Tender Qty & Unit */}
      <td className="py-3 pr-3 align-top whitespace-nowrap">
        {task.boq_quantity !== undefined && task.boq_quantity !== null && task.boq_quantity > 0 ? (
          <div className="text-xs">
            <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
              {Number(task.boq_quantity).toLocaleString()}
            </span>
            <span className="text-slate-500 dark:text-slate-400 text-[11px] ml-1 font-medium">
              {task.boq_unit || ''}
            </span>
          </div>
        ) : (
          <span className="text-xs text-slate-400 dark:text-slate-500 font-mono">—</span>
        )}
      </td>

      {/* Drawing Reference */}
      <td className="py-3 pr-3 align-top whitespace-nowrap hidden sm:table-cell">
        {task.drawing_ref ? (
          <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800/80 px-2 py-0.5 rounded-md" title={`Engineering Drawing: ${task.drawing_ref}`}>
            <FileText size={10} className="text-blue-500" />
            {task.drawing_ref}
          </span>
        ) : (
          <span className="text-xs text-slate-300 dark:text-slate-600 font-mono">—</span>
        )}
      </td>

      {/* Work Package */}
      <td className="py-3 pr-3 align-top whitespace-nowrap hidden md:table-cell">
        {(task.work_package_code || task.work_package_name) ? (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-950/60 border border-purple-200 dark:border-purple-800/80 px-2 py-0.5 rounded-md" title={task.work_package_name}>
            <Layers size={10} className="text-purple-500" />
            {task.work_package_code || task.work_package_name}
          </span>
        ) : (
          <span className="text-xs text-slate-300 dark:text-slate-600 font-mono">—</span>
        )}
      </td>

      {/* Trade */}
      <td className="py-3 pr-3 align-top whitespace-nowrap hidden lg:table-cell">
        {task.trade && (
          <span className={cn('text-[10px] font-bold px-2 py-0.5 rounded whitespace-nowrap', TRADE_PILL[task.trade] || 'bg-gray-100 text-gray-600')}>
            {task.trade}
          </span>
        )}
      </td>

      {/* Status */}
      <td className="py-3 pr-3 align-top whitespace-nowrap">
        <span className={cn('text-[10px] font-bold px-2.5 py-0.5 rounded-full whitespace-nowrap', statusCfg.bg, statusCfg.text, 'border', statusCfg.border)}>
          {task.status}
        </span>
      </td>

      {/* Progress */}
      <td className="py-3 pr-4 w-28 align-top hidden xl:table-cell">
        <div className="flex items-center gap-2">
          <div className="flex-1 h-1.5 bg-gray-100 dark:bg-slate-700 rounded-full overflow-hidden">
            <div
              className={cn('h-1.5 rounded-full transition-all', isDone ? 'bg-emerald-500' : 'bg-blue-500')}
              style={{ width: `${Math.min(task.progress || 0, 100)}%` }}
            />
          </div>
          <span className="text-[10px] font-bold text-gray-600 dark:text-slate-300 w-7 text-right">{task.progress || 0}%</span>
        </div>
      </td>

      {/* Due date */}
      <td className="py-3 pr-3 align-top whitespace-nowrap hidden xl:table-cell">
        {task.end ? (
          <span className={cn('text-[10px] font-medium whitespace-nowrap', isOverdue ? 'text-red-600 font-bold' : 'text-gray-500 dark:text-slate-400')}>
            {fmtDate(task.end)}
          </span>
        ) : <span className="text-[10px] text-gray-300 dark:text-slate-600">—</span>}
      </td>

      {/* Evidence */}
      <td className="py-3 pr-3 align-top whitespace-nowrap hidden lg:table-cell">
        {task.evidence_url ? (
          <button onClick={() => onViewPhoto(task)} className="group/ev flex items-center gap-1">
            <span className="text-[9px] bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.5 rounded font-bold border border-emerald-200 dark:border-emerald-800 flex items-center gap-1 group-hover/ev:bg-emerald-200 transition-colors">
              <Camera size={9} /> Photo
            </span>
          </button>
        ) : isDone ? (
          <button onClick={() => onComplete(task)} className="text-[9px] bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 px-1.5 py-0.5 rounded font-bold border border-amber-200 dark:border-amber-800 hover:bg-amber-200 transition-colors">
            + Add
          </button>
        ) : null}
      </td>

      {/* Actions */}
      <td className="py-3 pr-3 text-right align-top">
        <div className="flex items-center justify-end gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity" ref={menuRef}>
          {!isDone ? (
            <button
              onClick={() => onComplete(task)}
              className="p-1.5 text-gray-300 dark:text-slate-500 hover:text-emerald-600 hover:bg-emerald-50 dark:hover:bg-slate-700 rounded-lg transition-colors"
              title="Mark Done + Evidence"
            >
              <Camera size={13} />
            </button>
          ) : task.evidence_url ? (
            <button
              onClick={() => onViewPhoto(task)}
              className="p-1.5 text-emerald-400 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-slate-700 rounded-lg transition-colors"
              title="View evidence photo"
            >
              <Eye size={13} />
            </button>
          ) : null}
          <button
            onClick={() => onEdit(task)}
            className="p-1.5 text-gray-300 dark:text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-700 rounded-lg transition-colors"
            title="Edit"
          >
            <Edit3 size={13} />
          </button>
          <div className="relative">
            <button
              onClick={() => setMenuOpen(v => !v)}
              className="p-1.5 text-gray-300 dark:text-slate-500 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 rounded-lg transition-colors"
            >
              <MoreHorizontal size={13} />
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-7 z-20 bg-white dark:bg-slate-800 rounded-xl border border-gray-100 dark:border-slate-700 shadow-xl py-1 min-w-[150px]">
                {STATUSES.filter(s => s.id !== task.status).map(s => (
                  <button
                    key={s.id}
                    onClick={() => { setMenuOpen(false); onMoveStatus(task, s.id); }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors"
                  >
                    <span className={cn('w-2 h-2 rounded-full', s.dot)} /> {s.label}
                  </button>
                ))}
                <div className="border-t border-gray-100 dark:border-slate-700 my-1" />
                <button
                  onClick={() => { setMenuOpen(false); onDelete(task); }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  <Trash2 size={12} /> Delete
                </button>
              </div>
            )}
          </div>
        </div>
      </td>
    </tr>
  );
}

// ─── Photo Lightbox ────────────────────────────────────────────────────────────
function PhotoLightbox({ task, onClose }: { task: Task | null; onClose: () => void }) {
  if (!task?.evidence_url) return null;
  return (
    <div
      className="fixed inset-0 z-[80] bg-black/90 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="relative bg-slate-900 rounded-2xl overflow-hidden max-w-4xl w-full shadow-2xl border border-slate-700 flex flex-col max-h-[90vh]"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 bg-slate-950/80 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <span className="w-2 h-2 bg-emerald-400 rounded-full" />
            <div>
              <p className="text-xs font-bold text-white">{task.title}</p>
              <p className="text-[10px] text-slate-400 font-mono">{task.wbs_code} · Task Completion Evidence</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-lg transition-colors">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-auto bg-black/50 flex items-center justify-center p-4">
          <img src={task.evidence_url} alt="Evidence" className="max-h-[70vh] w-auto max-w-full rounded-xl shadow-lg object-contain" />
        </div>
        {task.evidence_notes && (
          <div className="px-5 py-3 bg-slate-950/90 border-t border-slate-800">
            <p className="text-xs text-slate-300"><span className="text-emerald-400 font-bold">Signoff Notes: </span>{task.evidence_notes}</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Main Page ─────────────────────────────────────────────────────────────────
interface TasksBoardPageProps {
  navigate: (page: string, param?: string) => void;
  projects: any[];
  selectedProject: string;
  setSelectedProject: (id: string) => void;
  addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
  user: any;
}

export function TasksBoardPage({
  navigate, projects, selectedProject, setSelectedProject, addToast, user
}: TasksBoardPageProps) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('kanban');
  const [search, setSearch] = useState('');
  const [tradeFilter, setTradeFilter] = useState('All');
  const [showFilters, setShowFilters] = useState(false);

  // Modal state
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [completingTask, setCompletingTask] = useState<Task | null>(null);
  const [lightboxTask, setLightboxTask] = useState<Task | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const params: Record<string, string> = {};
      if (selectedProject) params.project_id = selectedProject;
      const data = await tasksApi.list(params);
      setTasks(Array.isArray(data) ? data : []);
    } catch {
      addToast('error', 'Failed to load tasks');
    } finally {
      setLoading(false);
    }
  }, [selectedProject, addToast]);

  useEffect(() => { loadTasks(); }, [loadTasks]);

  // Real-Time SSE sync for Tasks & Master Schedule
  useEffect(() => {
    const onRealtime = (e: any) => {
      const detail = e?.detail;
      if (!detail) return;
      if (detail.module === 'tasks' && (!selectedProject || !detail.projectId || detail.projectId === selectedProject)) {
        loadTasks();
      }
    };
    window.addEventListener('mep-realtime-event', onRealtime as EventListener);
    return () => window.removeEventListener('mep-realtime-event', onRealtime as EventListener);
  }, [selectedProject, loadTasks]);

  const [groupByPackage, setGroupByPackage] = useState(false);
  const [collapsedPackages, setCollapsedPackages] = useState<Record<string, boolean>>({});

  const togglePackageCollapse = (code: string) => {
    setCollapsedPackages(prev => ({ ...prev, [code]: !prev[code] }));
  };

  const filtered = useMemo(() => {
    const list = tasks.filter(t => {
      const matchTrade = tradeFilter === 'All' || t.trade === tradeFilter;
      const q = search.toLowerCase();
      const matchSearch = !q ||
        (t.title || '').toLowerCase().includes(q) ||
        (t.wbs_code || '').toLowerCase().includes(q) ||
        (t.boq_ref || '').toLowerCase().includes(q) ||
        (t.boq_item_number || '').toLowerCase().includes(q) ||
        (t.drawing_ref || '').toLowerCase().includes(q) ||
        (t.work_package_code || '').toLowerCase().includes(q) ||
        (t.work_package_name || '').toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q);
      return matchTrade && matchSearch;
    });
    return [...list].sort((a, b) =>
      String(a.wbs_code || '999').localeCompare(String(b.wbs_code || '999'), undefined, { numeric: true })
    );
  }, [tasks, tradeFilter, search]);

  const [recalculating, setRecalculating] = useState(false);
  const handleRecalculateSchedule = async () => {
    if (!selectedProject || selectedProject === 'all') return;
    setRecalculating(true);
    try {
      const res = await api.post<{ updated_count: number }>(`/api/projects/${encodeURIComponent(selectedProject)}/recalculate-schedule`, {});
      addToast('success', res.updated_count ? `Updated ${res.updated_count} planned tasks.` : 'The planned task dates are up to date.');
      await loadTasks();
    } catch (err: any) {
      addToast('error', err?.message || 'Failed to recalculate schedule');
    } finally {
      setRecalculating(false);
    }
  };

  const packageGroups = useMemo(() => {
    const map = new Map<string, { code: string; name: string; tasks: Task[] }>();
    for (const t of filtered) {
      const code = t.work_package_code || 'WP-General';
      const name = t.work_package_name || (code === 'WP-General' ? 'General Scope & Preliminaries' : code);
      if (!map.has(code)) {
        map.set(code, { code, name, tasks: [] });
      }
      map.get(code)!.tasks.push(t);
    }
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  }, [filtered]);

  const handleOpenCreate = () => {
    setEditingTask(null);
    setShowEditModal(true);
  };

  const handleEdit = (t: Task) => {
    setEditingTask(t);
    setShowEditModal(true);
  };

  const handleDelete = async (t: Task) => {
    if (!confirm(`Delete task "${t.title}"? This cannot be undone.`)) return;
    try {
      await tasksApi.delete(t.id);
      addToast('success', 'Task deleted');
      loadTasks();
    } catch (err: any) {
      addToast('error', err.message || 'Delete failed');
    }
  };

  const handleMoveStatus = async (t: Task, newStatus: TaskStatus) => {
    // Route to completion modal when marking complete (requires photo)
    if (newStatus === 'Completed') {
      setCompletingTask(t);
      return;
    }
    try {
      const progress = newStatus === 'In Progress' ? Math.max(t.progress || 25, 25) : (newStatus === 'Not Started' ? 0 : t.progress);
      await tasksApi.update(t.id, { status: newStatus, progress });
      addToast('success', `Moved to ${newStatus}`);
      loadTasks();
    } catch (err: any) {
      addToast('error', err.message || 'Update failed');
    }
  };

  const trades = ['All', ...Array.from(new Set(tasks.map(t => t.trade).filter(Boolean) as string[]))];

  return (
    <div className="flex flex-col gap-5 h-full">
      {/* ── Page Header ─────────────────────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-gray-900 leading-tight">BOQ Work Programme</h1>
          <p className="text-xs text-gray-400 mt-0.5">Construction task board · drag tasks to Done · attach evidence photos</p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {/* View Toggle */}
          <div className="flex items-center bg-gray-100 dark:bg-slate-800 rounded-xl p-0.5 border border-transparent dark:border-slate-700">
            <button
              onClick={() => setViewMode('gantt')}
              className={cn('px-3 py-1.5 rounded-[10px] text-xs font-semibold transition-all flex items-center gap-1.5',
                viewMode === 'gantt' ? 'bg-white dark:bg-slate-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-200'
              )}
            >
              <GanttChartSquare size={13} /> Gantt
            </button>
            <button
              onClick={() => setViewMode('kanban')}
              className={cn('px-3 py-1.5 rounded-[10px] text-xs font-semibold transition-all flex items-center gap-1.5',
                viewMode === 'kanban' ? 'bg-white dark:bg-slate-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-200'
              )}
            >
              <LayoutGrid size={13} /> Board
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={cn('px-3 py-1.5 rounded-[10px] text-xs font-semibold transition-all flex items-center gap-1.5',
                viewMode === 'list' ? 'bg-white dark:bg-slate-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-200'
              )}
            >
              <List size={13} /> List
            </button>
            <button
              onClick={() => setViewMode('calendar')}
              className={cn('px-3 py-1.5 rounded-[10px] text-xs font-semibold transition-all flex items-center gap-1.5',
                viewMode === 'calendar' ? 'bg-white dark:bg-slate-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-200'
              )}
            >
              <Calendar size={13} /> Calendar
            </button>
          </div>
          <button
            onClick={handleRecalculateSchedule}
            disabled={recalculating || !selectedProject || selectedProject === 'all'}
            className="flex items-center gap-1.5 px-3 py-2 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-xs font-bold rounded-xl hover:bg-amber-100 dark:hover:bg-amber-900/60 transition-colors disabled:opacity-50"
            title={!selectedProject || selectedProject === 'all' ? 'Select one project to sequence its schedule' : 'Recalculate planned dates for unstarted tasks'}
          >
            <Sparkles size={13} /> {recalculating ? 'Sequencing…' : 'Auto-Sequence'}
          </button>
          <button
            onClick={loadTasks}
            className="p-2 text-gray-500 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
            title="Refresh"
          >
            <RefreshCw size={15} />
          </button>
          <button
            onClick={handleOpenCreate}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 text-white text-xs font-bold rounded-xl hover:bg-blue-700 transition-colors shadow-sm"
          >
            <Plus size={14} /> New Task
          </button>
        </div>
      </div>

      {/* ── KPI Strip ───────────────────────────────────────────────────────── */}
      <KpiStrip tasks={tasks} />

      {/* ── Toolbar ─────────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white/70 dark:bg-slate-900/80 p-2 sm:p-2.5 rounded-2xl border border-gray-100 dark:border-slate-800 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          {/* Search */}
          <div className="flex items-center gap-2 flex-1 min-w-[180px] max-w-sm bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl px-3 py-2 shadow-xs">
            <Search size={14} className="text-gray-400 dark:text-slate-400 flex-shrink-0" />
            <input
              type="text"
              placeholder="Search tasks, WBS, BOQ ref…"
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="bg-transparent text-xs w-full focus:outline-none text-gray-800 dark:text-slate-100 placeholder-gray-400 dark:placeholder-slate-500 touch-manipulation"
            />
            {search && (
              <button onClick={() => setSearch('')} className="text-gray-400 hover:text-gray-600 dark:text-slate-400 dark:hover:text-slate-200">
                <X size={12} />
              </button>
            )}
          </div>

          {/* Project selector */}
          <select
            value={selectedProject}
            onChange={e => setSelectedProject(e.target.value)}
            className="text-xs font-semibold border border-gray-200 dark:border-slate-700 rounded-xl px-2.5 py-2 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-xs max-w-[180px] truncate touch-manipulation"
          >
            <option value="">All Projects</option>
            {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>

          {/* Trade filter pills */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 max-w-full">
            {trades.map(trade => (
              <button
                key={trade}
                onClick={() => setTradeFilter(trade)}
                className={cn(
                  'px-2.5 py-1.5 rounded-lg text-[10px] font-bold transition-colors whitespace-nowrap border touch-manipulation flex-shrink-0',
                  tradeFilter === trade
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-white dark:bg-slate-800 text-gray-600 dark:text-slate-300 border-gray-200 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-700'
                )}
              >
                {trade}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {viewMode === 'list' && (
            <button
              type="button"
              onClick={() => setGroupByPackage(!groupByPackage)}
              className={cn(
                'px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 border shadow-xs',
                groupByPackage
                  ? 'bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-300 dark:border-purple-800'
                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-gray-200 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-700'
              )}
              title="Group tasks by official Tender Work Package"
            >
              <Layers size={13} className={groupByPackage ? 'text-purple-600 dark:text-purple-400' : 'text-slate-400'} />
              <span>Group by Package</span>
            </button>
          )}

          <div className="text-[11px] text-gray-400 dark:text-slate-400 font-medium whitespace-nowrap px-1">
            {filtered.length} of {tasks.length} tasks
          </div>
        </div>
      </div>

      {/* ── Content ─────────────────────────────────────────────────────────── */}
      {loading ? (
        <div className="flex items-center justify-center py-24">
          <div className="flex flex-col items-center gap-3">
            <div className="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-gray-400">Loading tasks…</p>
          </div>
        </div>
      ) : viewMode === 'gantt' ? (
        /* ── Master Schedule Gantt Timeline ────────────────────────────────── */
        (() => {
          const validStarts = filtered.map(t => t.start || t.baseline_start_date).filter(Boolean).map(d => new Date(d!).getTime()).filter(n => !isNaN(n));
          const validEnds = filtered.map(t => t.end || t.baseline_end_date).filter(Boolean).map(d => new Date(d!).getTime()).filter(n => !isNaN(n));
          const minTs = validStarts.length ? Math.min(...validStarts) : Date.now();
          const maxTs = validEnds.length ? Math.max(...validEnds, minTs + 14 * 86400000) : minTs + 90 * 86400000;
          const totalSpan = Math.max(86400000, maxTs - minTs);
          const todayTs = Date.now();
          const todayPct = Math.min(100, Math.max(0, ((todayTs - minTs) / totalSpan) * 100));

          return (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-100 dark:border-slate-800 shadow-xs overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                <span className="font-bold text-slate-700 dark:text-slate-200">
                  Master Programme Timeline ({new Date(minTs).toISOString().slice(0, 10)} → {new Date(maxTs).toISOString().slice(0, 10)})
                </span>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Completed</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-blue-600 inline-block" /> In Progress</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-slate-400 inline-block" /> Not Started</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Blocked</span>
                </div>
              </div>
              {filtered.length === 0 ? (
                <div className="p-12 text-center text-xs text-slate-400">No tasks match your filter.</div>
              ) : (
                <div className="divide-y divide-gray-100 dark:divide-slate-800 overflow-x-auto">
                  {filtered.map(t => {
                    const sTs = t.start ? new Date(t.start).getTime() : minTs;
                    const eTs = t.end ? new Date(t.end).getTime() : sTs + 14 * 86400000;
                    const leftPct = Math.max(0, Math.min(96, ((sTs - minTs) / totalSpan) * 100));
                    const widthPct = Math.max(3, Math.min(100 - leftPct, ((Math.max(eTs, sTs + 86400000) - sTs) / totalSpan) * 100));
                    const durDays = t.duration || Math.max(1, Math.round((eTs - sTs) / 86400000) + 1);
                    const barColor = t.status === 'Completed'
                      ? 'bg-emerald-500/25 border-emerald-500'
                      : t.status === 'Blocked'
                        ? 'bg-rose-500/25 border-rose-500'
                        : t.status === 'In Progress'
                          ? 'bg-blue-500/25 border-blue-600'
                          : 'bg-slate-200 dark:bg-slate-700 border-slate-400';
                    const fillColor = t.status === 'Completed'
                      ? 'bg-emerald-500'
                      : t.status === 'Blocked'
                        ? 'bg-rose-500'
                        : t.status === 'In Progress'
                          ? 'bg-blue-600'
                          : 'bg-slate-500';

                    return (
                      <div
                        key={t.id}
                        onClick={() => handleEdit(t)}
                        className="grid grid-cols-12 items-center gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors min-w-[760px]"
                      >
                        <div className="col-span-5 flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex-shrink-0">
                            {t.wbs_code || '—'}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{t.title}</p>
                            <p className="text-[10px] text-slate-400 truncate">
                              {t.trade || 'MEP'} · {t.start || '—'} → {t.end || '—'} ({durDays}d)
                            </p>
                          </div>
                        </div>
                        <div className="col-span-6 relative h-7 bg-slate-100/70 dark:bg-slate-800/70 rounded-lg overflow-hidden">
                          {todayPct > 0 && todayPct < 100 && (
                            <div
                              className="absolute top-0 bottom-0 w-px bg-rose-500/70 z-10"
                              style={{ left: `${todayPct}%` }}
                              title="Today"
                            />
                          )}
                          <div
                            className={`absolute top-1.5 bottom-1.5 rounded-md border ${barColor} overflow-hidden`}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            title={`${t.title}: ${t.start || ''} → ${t.end || ''} (${t.progress || 0}%)`}
                          >
                            <div
                              className={`h-full ${fillColor} transition-all`}
                              style={{ width: `${Math.min(100, Math.max(0, Number(t.progress || 0)))}%` }}
                            />
                          </div>
                        </div>
                        <div className="col-span-1 text-right text-xs font-bold text-slate-700 dark:text-slate-200">
                          {Number(t.progress || 0)}%
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()
      ) : viewMode === 'kanban' ? (
        /* ── Kanban Board (Horizontal scroll with touch snap) ──────────────── */
        <div className="flex gap-3 sm:gap-4 overflow-x-auto pb-4 scroll-smooth snap-x">
          {STATUSES.map(status => (
            <KanbanColumn
              key={status.id}
              status={status}
              tasks={filtered.filter(t => t.status === status.id)}
              onEdit={handleEdit}
              onDelete={handleDelete}
              onMoveStatus={handleMoveStatus}
              onComplete={t => setCompletingTask(t)}
              onViewPhoto={t => setLightboxTask(t)}
              onAddTask={handleOpenCreate}
            />
          ))}
        </div>
      ) : viewMode === 'calendar' ? (
        /* ── Interactive Calendar Programme View (Month / Week / Day) ───────── */
        <CalendarProgrammeView
          tasks={filtered}
          projectId={selectedProject || (projects[0]?.id ?? '')}
          onEditTask={handleEdit}
          onAddTaskDate={(dateStr) => {
            setEditingTask({
              id: '',
              title: '',
              status: 'Not Started',
              progress: 0,
              start: dateStr,
              end: dateStr,
              trade: tradeFilter !== 'All' ? tradeFilter : 'Electrical'
            } as any);
            setShowEditModal(true);
          }}
          onRefreshTasks={loadTasks}
          addToast={addToast}
        />
      ) : (
        /* ── List View (Complete BOQ Tender Schedule & Specifications) ────── */
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-100 dark:border-slate-800 shadow-xs overflow-x-auto">
          {filtered.length === 0 ? (
            <div className="py-16 text-center">
              <Layers size={36} className="mx-auto text-gray-200 dark:text-slate-700 mb-3" />
              <p className="text-sm font-medium text-gray-500 dark:text-slate-400">No tasks found</p>
              <p className="text-xs text-gray-400 dark:text-slate-500 mt-1">Try adjusting your filters or search term</p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[900px]">
              <thead>
                <tr className="border-b border-gray-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
                  <th className="w-2 pl-4 py-2.5" />
                  <th className="py-2.5 pr-3 text-left text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">BOQ Item #</th>
                  <th className="py-2.5 pr-4 text-left text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider">Task Scope &amp; Specification</th>
                  <th className="py-2.5 pr-3 text-left text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Tender Qty</th>
                  <th className="py-2.5 pr-3 text-left text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap hidden sm:table-cell">Drawing</th>
                  <th className="py-2.5 pr-3 text-left text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap hidden md:table-cell">Package</th>
                  <th className="py-2.5 pr-3 text-left text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap hidden lg:table-cell">Trade</th>
                  <th className="py-2.5 pr-3 text-left text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">Status</th>
                  <th className="py-2.5 pr-4 text-left text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap hidden xl:table-cell w-28">Progress</th>
                  <th className="py-2.5 pr-3 text-left text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap hidden xl:table-cell">Due</th>
                  <th className="py-2.5 pr-3 text-left text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap hidden lg:table-cell">Evidence</th>
                  <th className="py-2.5 pr-3 text-right text-[10px] font-bold text-gray-400 dark:text-slate-400 uppercase tracking-wider w-24">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-slate-800/80">
                {groupByPackage ? (
                  packageGroups.map(group => {
                    const isCollapsed = collapsedPackages[group.code];
                    const completedInGroup = group.tasks.filter(t => t.status === 'Completed').length;
                    const groupProgressPct = group.tasks.length > 0 ? Math.round((completedInGroup / group.tasks.length) * 100) : 0;

                    return (
                      <React.Fragment key={group.code}>
                        <tr className="bg-slate-100/90 dark:bg-slate-800/90 border-t border-b border-slate-200 dark:border-slate-700">
                          <td colSpan={12} className="py-2.5 px-4">
                            <div className="flex items-center justify-between">
                              <button
                                type="button"
                                onClick={() => togglePackageCollapse(group.code)}
                                className="flex items-center gap-2.5 text-left font-bold text-xs text-slate-800 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                              >
                                {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                                <span className="font-mono text-purple-700 dark:text-purple-300 bg-purple-100 dark:bg-purple-950/80 border border-purple-200 dark:border-purple-800/80 px-2 py-0.5 rounded text-[11px] font-bold">
                                  {group.code}
                                </span>
                                <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">{group.name}</span>
                                <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                                  ({group.tasks.length} {group.tasks.length === 1 ? 'item' : 'items'})
                                </span>
                              </button>
                              <div className="flex items-center gap-3">
                                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 hidden sm:inline">
                                  {completedInGroup}/{group.tasks.length} done ({groupProgressPct}%)
                                </span>
                                <div className="w-20 sm:w-28 h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                                  <div
                                    className="h-2 bg-emerald-500 rounded-full transition-all"
                                    style={{ width: `${groupProgressPct}%` }}
                                  />
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                        {!isCollapsed && group.tasks.map(t => (
                          <ListRow
                            key={t.id}
                            task={t}
                            onEdit={handleEdit}
                            onDelete={handleDelete}
                            onMoveStatus={handleMoveStatus}
                            onComplete={t => setCompletingTask(t)}
                            onViewPhoto={t => setLightboxTask(t)}
                          />
                        ))}
                      </React.Fragment>
                    );
                  })
                ) : (
                  filtered.map(t => (
                    <ListRow
                      key={t.id}
                      task={t}
                      onEdit={handleEdit}
                      onDelete={handleDelete}
                      onMoveStatus={handleMoveStatus}
                      onComplete={t => setCompletingTask(t)}
                      onViewPhoto={t => setLightboxTask(t)}
                    />
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* ── Modals ──────────────────────────────────────────────────────────── */}
      <TaskDetailModal
        open={showEditModal}
        onClose={() => { setShowEditModal(false); setEditingTask(null); }}
        onSaved={loadTasks}
        task={editingTask}
        projectId={selectedProject || (projects[0]?.id ?? '')}
      />

      <CompleteTaskModal
        open={!!completingTask}
        task={completingTask}
        onClose={() => setCompletingTask(null)}
        onCompleted={loadTasks}
        onToast={addToast}
      />

      <PhotoLightbox
        task={lightboxTask}
        onClose={() => setLightboxTask(null)}
      />
    </div>
  );
}
