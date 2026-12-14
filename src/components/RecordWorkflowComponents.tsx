import React, { useCallback, useEffect, useState } from 'react';
import {
  Check, ChevronRight, ExternalLink, History, MessageSquare,
  RefreshCw, Wifi, WifiOff, ArrowUpRight, Send
} from 'lucide-react';
import { api, messagesApi } from '../api';
import {
  dispatchNavigateEvent,
  useRealtimeRefresh,
  useRealtimeStatus,
} from '../hooks/useRealtimeRefresh';

// ─── 1. Live SSE Connection Status Pill ───────────────────────────────────────
export function LiveSyncStatusPill({
  labelLive = 'Live',
  labelSyncing = 'Reconnecting',
  labelOffline = 'Offline',
  darkSurface = false,
  compactOnMobile = true,
}: {
  labelLive?: string;
  labelSyncing?: string;
  labelOffline?: string;
  darkSurface?: boolean;
  compactOnMobile?: boolean;
}) {
  const { sseConnected, isOnline, lastLiveEvent } = useRealtimeStatus();
  const [pulseFlash, setPulseFlash] = useState(false);

  useEffect(() => {
    if (!lastLiveEvent?.timestamp) return;
    setPulseFlash(true);
    const t = setTimeout(() => setPulseFlash(false), 1200);
    return () => clearTimeout(t);
  }, [lastLiveEvent?.timestamp]);

  const statusTone = !isOnline
    ? darkSurface
      ? 'bg-rose-950/60 text-rose-300 border-rose-800/70'
      : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/70'
    : sseConnected
      ? darkSurface
        ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800/70'
        : 'bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
      : darkSurface
        ? 'bg-amber-950/60 text-amber-300 border-amber-800/70'
        : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/70';

  const dotColor = !isOnline
    ? 'bg-rose-500'
    : sseConnected
      ? 'bg-emerald-500 animate-pulse'
      : 'bg-amber-500 animate-pulse';

  const statusText = !isOnline ? labelOffline : sseConnected ? labelLive : labelSyncing;
  const lastTime = lastLiveEvent?.timestamp
    ? new Date(lastLiveEvent.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '';
  const tooltip = !isOnline
    ? 'Browser is offline — updates will resume when reconnected'
    : lastLiveEvent
      ? `SSE Live Stream ${sseConnected ? 'Connected' : 'Reconnecting'} · Last event: ${lastLiveEvent.module || 'system'} (${lastLiveEvent.action || 'update'}) at ${lastTime}`
      : `Real-Time Server-Sent Events (SSE): ${sseConnected ? 'Connected' : 'Connecting...'}`;

  return (
    <div
      className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[11px] font-mono font-semibold border transition-all ${statusTone} ${
        pulseFlash ? 'ring-2 ring-emerald-400/50' : ''
      }`}
      title={tooltip}
      aria-label={tooltip}
    >
      <span className={`w-2 h-2 rounded-full flex-shrink-0 ${dotColor}`} />
      {!isOnline ? <WifiOff size={12} className="flex-shrink-0" /> : <Wifi size={12} className="flex-shrink-0 hidden sm:inline" />}
      <span className={compactOnMobile ? 'hidden sm:inline' : ''}>{statusText}</span>
      {sseConnected && isOnline && lastLiveEvent?.module && (
        <span className="hidden xl:inline text-[10px] opacity-75 truncate max-w-[90px]">
          · {lastLiveEvent.module}
        </span>
      )}
    </div>
  );
}

// ─── 2. Clickable Stage / Status Ribbon ────────────────────────────
export interface StageRibbonProps {
  stages: string[];
  currentStage: string;
  onSelectStage?: (stage: string) => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
}

export function StageRibbon({
  stages,
  currentStage,
  onSelectStage,
  disabled = false,
  size = 'sm',
}: StageRibbonProps) {
  const normCurrent = String(currentStage || '').trim().toLowerCase();
  const activeIdx = stages.findIndex(s => s.toLowerCase() === normCurrent);

  return (
    <div className="flex items-center flex-wrap gap-1 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-1">
      {stages.map((stage, idx) => {
        const isCurrent = idx === activeIdx;
        const isDone = activeIdx > -1 && idx < activeIdx;
        const clickable = Boolean(onSelectStage) && !disabled && !isCurrent;
        return (
          <React.Fragment key={stage}>
            <button
              type="button"
              disabled={!clickable}
              onClick={() => clickable && onSelectStage?.(stage)}
              className={`inline-flex items-center gap-1.5 rounded-lg font-semibold transition-all ${
                size === 'sm' ? 'px-2.5 py-1 text-[11px]' : 'px-3 py-1.5 text-xs'
              } ${
                isCurrent
                  ? 'bg-slate-900 text-white dark:bg-amber-600 shadow-xs'
                  : isDone
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60'
                    : 'text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800'
              } ${clickable ? 'cursor-pointer hover:ring-1 hover:ring-slate-300' : 'cursor-default'}`}
              title={clickable ? `Move stage to ${stage}` : stage}
            >
              {isDone && <Check size={11} className="text-emerald-600 dark:text-emerald-400" />}
              <span>{stage}</span>
            </button>
            {idx < stages.length - 1 && (
              <ChevronRight size={12} className="text-slate-300 dark:text-slate-600 flex-shrink-0" />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

// ─── 3. Cross-Module Drilldown Links (BOQ -> Tasks -> POs -> Submittals -> Docs -> Logs) ─
export interface CrossModuleLinkItem {
  label: string;
  route: string;
  param?: string;
  search?: string;
  tone?: 'slate' | 'blue' | 'amber' | 'emerald' | 'indigo' | 'purple';
}

const TONE_CLASSES: Record<string, string> = {
  slate: 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200/70',
  blue: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100',
  amber: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100',
  emerald: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100',
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100',
  purple: 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100',
};

export function CrossModuleLinks({
  links,
  compact = false,
}: {
  links: CrossModuleLinkItem[];
  compact?: boolean;
}) {
  const valid = links.filter(l => l && l.label && l.route);
  if (valid.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {valid.map((link, i) => (
        <button
          key={`${link.route}-${link.label}-${i}`}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            dispatchNavigateEvent(link.route, link.param, link.search);
          }}
          className={`inline-flex items-center gap-1 rounded-md border font-semibold transition-colors cursor-pointer ${
            compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-1 text-[11px]'
          } ${TONE_CLASSES[link.tone || 'blue']}`}
          title={`Open in ${link.route}`}
        >
          <span className="truncate max-w-[180px]">{link.label}</span>
          <ArrowUpRight size={compact ? 10 : 11} className="flex-shrink-0 opacity-75" />
        </button>
      ))}
    </div>
  );
}

// ─── 4. Per-record discussion and audit feed ───────────
export interface RecordChatterProps {
  projectId?: string;
  moduleName: string;
  recordId: string;
  recordTitle?: string;
  allowNotePost?: boolean;
  onNotePosted?: () => void;
}

export function RecordChatter({
  projectId,
  moduleName,
  recordId,
  recordTitle,
  allowNotePost = true,
  onNotePosted,
}: RecordChatterProps) {
  const [entries, setEntries] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState('');
  const [posting, setPosting] = useState(false);
  const [postFailed, setPostFailed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const latestRead = React.useRef(0);

  const loadChatter = useCallback(async () => {
    if (!recordId) return;
    const current = ++latestRead.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const params = new URLSearchParams();
      if (projectId && projectId !== 'ALL' && projectId !== 'all') params.set('project_id', projectId);
      const activity = await api.get<any>(`/api/chatter/${encodeURIComponent(moduleName)}/${encodeURIComponent(recordId)}?${params}`);
      const rows = Array.isArray(activity) ? activity : activity?.entries;
      if (!Array.isArray(rows)) throw new Error('Invalid activity');
      if (current === latestRead.current) setEntries(rows.slice(0, 25));
    } catch {
      if (current === latestRead.current) setLoadFailed(true);
    } finally {
      if (current === latestRead.current) setLoading(false);
    }
  }, [projectId, moduleName, recordId]);

  useEffect(() => {
    setEntries([]);
    loadChatter();
    return () => { latestRead.current++; };
  }, [loadChatter]);

  useRealtimeRefresh(loadChatter, { projectId });

  const handlePostNote = async () => {
    if (posting) return;
    setPostFailed(false);
    if (!note.trim() || !projectId || projectId === 'ALL') return;
    setPosting(true);
    try {
      await messagesApi.create(projectId, {
        channel: 'team',
        subject: `${moduleName.toUpperCase()} · ${recordTitle || recordId}`,
        body: note.trim(),
        linked_item_type: moduleName,
        linked_item_id: recordId,
      });
      setNote('');
      onNotePosted?.();
      loadChatter();
    } catch {
      setPostFailed(true);
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 p-3.5 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <History size={14} className="text-slate-600 dark:text-slate-300" />
          <span className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
            Activity
          </span>
          <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300">
            {entries.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {projectId && projectId !== 'ALL' && (
            <button
              type="button"
              onClick={() => dispatchNavigateEvent('messages', recordId)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:underline"
            >
              <MessageSquare size={11} />
              Correspondence
              <ExternalLink size={10} />
            </button>
          )}
          <button
            type="button"
            onClick={loadChatter}
            className="p-1 rounded hover:bg-slate-200/70 text-slate-500"
            title="Refresh chatter"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {allowNotePost && projectId && projectId !== 'ALL' && (
        <div className="flex items-center gap-2">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            aria-label="Team note"
            placeholder="Add a team note"
            disabled={posting}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                handlePostNote();
              }
            }}
            className="flex-1 text-xs px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={handlePostNote}
            disabled={posting || !note.trim()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40"
          >
            <Send size={11} />
            Post
          </button>
        </div>
      )}
      {postFailed && <p role="alert">Couldn’t post the note. Try again.</p>}
      {loadFailed ? <p role="alert">Couldn’t load activity. <button type="button" onClick={loadChatter}>Retry</button></p> : entries.length === 0 ? (
        <p className="text-[11px] text-slate-400 italic py-1">
          {loading ? 'Loading activity...' : 'No activity yet.'}
        </p>
      ) : (
        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
          {entries.map((entry: any) => (
            <div
              key={entry.id}
              className="flex items-start justify-between gap-2 bg-white dark:bg-slate-800/80 border border-slate-100 dark:border-slate-700 rounded-lg px-2.5 py-2 text-[11px]"
            >
              <div className="min-w-0">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  {entry.actor_name || entry.user_name || entry.user_id || 'System'}
                </span>{' '}
                <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-mono text-[10px] uppercase">
                  {entry.action}
                </span>
                {(entry.details || entry.summary !== entry.action) && (
                  <p className="text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {entry.summary || (typeof entry.details === 'string' ? entry.details : JSON.stringify(entry.details))}
                  </p>
                )}
              </div>
              <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap flex-shrink-0">
                {(entry.timestamp || entry.created_at || '').replace('T', ' ').slice(0, 16)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
