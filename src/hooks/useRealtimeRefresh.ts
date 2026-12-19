import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { subscribeRealtimeEvents } from '../api';

export interface LiveEventInfo {
  type?: string;
  module?: string;
  action?: string;
  projectId?: string;
  recordId?: string;
  title?: string;
  message?: string;
  targetUserId?: string;
  timestamp?: string;
}

interface RealtimeContextValue {
  sseConnected: boolean;
  isOnline: boolean;
  lastLiveEvent: LiveEventInfo | null;
}

const RealtimeContext = createContext<RealtimeContextValue>({
  sseConnected: false,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  lastLiveEvent: null,
});

export function RealtimeProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: React.ReactNode;
}) {
  const [sseConnected, setSseConnected] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [lastLiveEvent, setLastLiveEvent] = useState<LiveEventInfo | null>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      setSseConnected(false);
      return;
    }
    const unsubscribe = subscribeRealtimeEvents(
      (evt) => {
        if (evt && (evt.type === 'mutation' || evt.type === 'notification')) {
          setLastLiveEvent({
            type: evt.type,
            module: evt.module,
            action: evt.action || evt.title,
            projectId: evt.projectId,
            recordId: evt.recordId,
            title: evt.title,
            message: evt.message,
            targetUserId: evt.targetUserId,
            timestamp: evt.timestamp || new Date().toISOString(),
          });
        }
      },
      (connected) => setSseConnected(connected)
    );
    return unsubscribe;
  }, [enabled]);

  return React.createElement(
    RealtimeContext.Provider,
    { value: { sseConnected, isOnline, lastLiveEvent } },
    children
  );
}

export function useRealtimeStatus(): RealtimeContextValue {
  return useContext(RealtimeContext);
}

export interface UseRealtimeRefreshOptions {
  modules?: string[];
  projectId?: string;
  enabled?: boolean;
  debounceMs?: number;
}

/**
 * Subscribe any view or modal to `mep-realtime-event` SSE updates.
 * Automatically filters by module and projectId (treating '' or 'ALL'/'all' as global)
 * and debounces rapid bursts of events.
 */
export function useRealtimeRefresh(
  onRefresh: (detail: LiveEventInfo) => void,
  options: UseRealtimeRefreshOptions = {}
) {
  const { modules, projectId, enabled = true, debounceMs = 150 } = options;
  const callbackRef = useRef(onRefresh);
  callbackRef.current = onRefresh;
  const modulesKey = modules ? modules.join(',') : '';

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const allowedModules = modulesKey ? modulesKey.split(',') : null;

    const handler = (e: Event) => {
      const detail: LiveEventInfo | undefined = (e as CustomEvent)?.detail;
      if (!detail) return;
      if (allowedModules && detail.module && !allowedModules.includes(detail.module)) {
        return;
      }
      const normProj = projectId && projectId !== 'ALL' && projectId !== 'all' ? projectId : '';
      if (normProj && detail.projectId && detail.projectId !== normProj) {
        return;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        callbackRef.current(detail);
      }, debounceMs);
    };

    window.addEventListener('mep-realtime-event', handler);
    return () => {
      window.removeEventListener('mep-realtime-event', handler);
      if (timer) clearTimeout(timer);
    };
  }, [enabled, modulesKey, projectId, debounceMs]);
}

export function dispatchNavigateEvent(route: string, param?: string, search?: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('mep-navigate', {
      detail: { route, param, search },
    })
  );
}

/**
 * Visibility-aware polling for roles the server deliberately sends no push events to
 * (Client portal, Subcontractor, field workers): the stream is fail-closed for them because
 * generic events carry no record-level visibility. Refreshes on an interval while the tab is
 * visible, and immediately when the tab becomes visible again.
 */
export function usePollingFallback(onPoll: () => void, intervalMs: number, enabled: boolean = true) {
  const callbackRef = useRef(onPoll);
  callbackRef.current = onPoll;
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof document === 'undefined') return;
    const tick = () => { if (document.visibilityState === 'visible') callbackRef.current(); };
    const timer = setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [enabled, intervalMs]);
}
