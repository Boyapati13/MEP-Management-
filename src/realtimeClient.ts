// Resilient Server-Sent Events client for the MEP real-time channel.
//
// Why this exists (replaces the inline EventSource code that was in api.ts):
//  * The browser's EventSource gives up permanently after any non-200 response
//    (proxy 502 during a redeploy, expired session...), so live updates stopped
//    until the user reloaded the page. This client reconnects with backoff.
//  * The session token was sent in the URL (?token=...), which ends up in proxy
//    and access logs. This client trades the bearer token for a single-use,
//    30-second ticket (POST /api/events/ticket) and puts only the ticket in the URL.
//  * Changes made while the connection was down were silently lost. After every
//    reconnect it emits {type:'resync'} so mounted views reload their data.
//  * Half-open connections (common on mobile networks) never raised an error. The
//    server sends a named `ping` event every 20 s; if nothing arrives for 60 s the
//    stream is torn down and re-established.

export interface RealtimeClientDeps {
  getToken: () => string | null;
  getBaseUrl: () => string;
  fetchFn?: typeof fetch;
  EventSourceCtor?: any;
  random?: () => number;
  watchdogMs?: number;
  staleAfterMs?: number;
}

const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 30000;

export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.min(attempt, 5));
  return Math.round(exp * (0.75 + random() * 0.5));
}

export function startRealtimeStream(
  onEvent: (event: any) => void,
  onStatusChange: ((connected: boolean) => void) | undefined,
  deps: RealtimeClientDeps
): () => void {
  const g: any = globalThis;
  const ES = deps.EventSourceCtor || g.EventSource;
  const fetchFn: typeof fetch | undefined = deps.fetchFn || (g.fetch ? g.fetch.bind(g) : undefined);
  if (!ES || !fetchFn) return () => {};

  const random = deps.random || Math.random;
  const watchdogMs = deps.watchdogMs ?? 15000;
  const staleAfterMs = deps.staleAfterMs ?? 60000;

  let closed = false;
  let es: any = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let watchdog: ReturnType<typeof setInterval> | null = null;
  let attempt = 0;
  let everConnected = false;
  let needsResync = false;
  let lastActivity = Date.now();
  let connecting = false;
  let connected = false;

  const setStatus = (value: boolean) => {
    if (connected === value) return;
    connected = value;
    onStatusChange?.(value);
  };

  const teardown = () => {
    if (watchdog) { clearInterval(watchdog); watchdog = null; }
    if (es) {
      es.onopen = null;
      es.onmessage = null;
      es.onerror = null;
      try { es.close(); } catch { /* ignore */ }
      es = null;
    }
  };

  const scheduleReconnect = () => {
    if (closed || retryTimer) return;
    const delay = backoffDelay(attempt++, random);
    retryTimer = setTimeout(() => { retryTimer = null; void connect(); }, delay);
  };

  const dropAndRetry = () => {
    needsResync = needsResync || everConnected;
    teardown();
    setStatus(false);
    scheduleReconnect();
  };

  const connect = async (): Promise<void> => {
    if (closed || connecting) return;
    connecting = true;
    try {
      teardown();
      const token = deps.getToken();
      if (!token) { setStatus(false); return; }
      const base = deps.getBaseUrl();

      let ticket = '';
      try {
        const res = await fetchFn(`${base}/api/events/ticket`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: '{}',
        });
        if (res.status === 401 || res.status === 403) { setStatus(false); return; } // session ended: stop
        if (!res.ok) throw new Error(`ticket ${res.status}`);
        ticket = String((await res.json())?.ticket || '');
        if (!ticket) throw new Error('empty ticket');
      } catch {
        dropAndRetry();
        return;
      }
      if (closed) return;

      lastActivity = Date.now();
      es = new ES(`${base}/api/events/stream?ticket=${encodeURIComponent(ticket)}`);
      es.onopen = () => {
        attempt = 0;
        lastActivity = Date.now();
        everConnected = true;
        setStatus(true);
        if (needsResync) {
          needsResync = false;
          onEvent({ type: 'resync', timestamp: new Date().toISOString() });
        }
      };
      es.onmessage = (msg: MessageEvent) => {
        lastActivity = Date.now();
        try {
          const data = JSON.parse(msg.data);
          if (data?.type === 'connected') return;
          onEvent(data);
        } catch { /* ignore malformed frame */ }
      };
      es.addEventListener?.('ping', () => { lastActivity = Date.now(); });
      es.onerror = () => dropAndRetry();
      watchdog = setInterval(() => {
        if (Date.now() - lastActivity > staleAfterMs) dropAndRetry();
      }, watchdogMs);
    } finally {
      connecting = false;
    }
  };

  const reconnectNow = () => {
    if (closed) return;
    const dead = !es || es.readyState === 2;
    if (!dead && connected) return;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    attempt = 0;
    void connect();
  };
  const onVisibility = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') reconnectNow(); };

  if (typeof g.addEventListener === 'function') g.addEventListener('online', reconnectNow);
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', onVisibility);

  void connect();

  return () => {
    closed = true;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    teardown();
    if (typeof g.removeEventListener === 'function') g.removeEventListener('online', reconnectNow);
    if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onVisibility);
    setStatus(false);
  };
}
