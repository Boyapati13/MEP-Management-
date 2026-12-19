// Unit test for src/realtimeClient.ts: reconnect, ticket auth, resync, watchdog, 401 stop.
import { startRealtimeStream, backoffDelay } from '../src/realtimeClient';

let passed = 0, failed = 0;
const ok = (c: boolean, d: string) => { if (c) { console.log(`  [PASS] ${d}`); passed++; } else { console.error(`  [FAIL] ${d}`); failed++; } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const waitFor = async (f: () => boolean, ms = 4000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await sleep(5); };

class FakeES {
  static all: FakeES[] = [];
  onopen: any; onmessage: any; onerror: any; readyState = 0; closed = false; listeners: Record<string, Function[]> = {};
  constructor(public url: string) { FakeES.all.push(this); }
  addEventListener(n: string, f: Function) { (this.listeners[n] ||= []).push(f); }
  close() { this.closed = true; this.readyState = 2; }
  open() { this.readyState = 1; this.onopen?.(); }
  msg(o: any) { this.onmessage?.({ data: JSON.stringify(o) }); }
  ping() { (this.listeners['ping'] || []).forEach(f => f()); }
  fail() { this.readyState = 2; this.onerror?.(); }
}

(async () => {
  console.log('MEP REALTIME CLIENT TESTS');
  // backoff shape
  ok(backoffDelay(0, () => 0.5) === 1000, 'backoff starts at 1s');
  ok(backoffDelay(10, () => 0.5) === 30000, 'backoff capped at 30s');
  ok(backoffDelay(3, () => 0) < backoffDelay(3, () => 1), 'backoff is jittered');

  // happy path + reconnect + resync + ticket-in-URL
  let ticketCalls = 0; let ticketStatus = 200; const authSeen: string[] = [];
  const fetchFn: any = async (url: string, init: any) => {
    ticketCalls++; authSeen.push(init.headers.Authorization);
    return { status: ticketStatus, ok: ticketStatus === 200, json: async () => ({ ticket: 'T' + ticketCalls }) };
  };
  const events: any[] = []; const statuses: boolean[] = [];
  const stop = startRealtimeStream(e => events.push(e), s => statuses.push(s),
    { getToken: () => 'SESSIONTOKEN', getBaseUrl: () => 'http://x', fetchFn, EventSourceCtor: FakeES, random: () => 0.5, watchdogMs: 20, staleAfterMs: 120 });
  await sleep(20);
  ok(FakeES.all.length === 1, 'opens one EventSource');
  ok(FakeES.all[0].url === 'http://x/api/events/stream?ticket=T1', 'URL carries the ticket');
  ok(!FakeES.all[0].url.includes('SESSIONTOKEN'), 'session token is NOT in the URL');
  ok(authSeen[0] === 'Bearer SESSIONTOKEN', 'ticket requested with bearer header');
  FakeES.all[0].open();
  ok(statuses.at(-1) === true, 'status connected');
  FakeES.all[0].msg({ type: 'connected' });
  FakeES.all[0].msg({ type: 'mutation', module: 'tasks', projectId: 'p1' });
  ok(events.length === 1 && events[0].module === 'tasks', "mutation delivered, 'connected' frame suppressed");

  FakeES.all[0].fail();
  ok(statuses.at(-1) === false && FakeES.all[0].closed, 'error -> disconnected and old stream closed');
  await waitFor(() => FakeES.all.length === 2);
  ok(FakeES.all.length === 2 && FakeES.all[1].url.endsWith('ticket=T2'), 'reconnects after backoff with a FRESH ticket');
  FakeES.all[1].open();
  ok(events.some(e => e.type === 'resync'), 'emits resync after reconnect (catch up on missed changes)');
  ok(events.filter(e => e.type === 'resync').length === 1, 'resync emitted exactly once');

  // watchdog: no ping/message for > staleAfterMs -> reconnect
  const before = FakeES.all.length;
  await waitFor(() => FakeES.all.length > before, 5000);
  ok(FakeES.all.length > before, 'watchdog reconnects a silent (half-open) stream');
  const live = FakeES.all.at(-1)!; live.open();
  const n = FakeES.all.length;
  for (let i = 0; i < 8; i++) { live.ping(); await sleep(30); }
  ok(FakeES.all.length === n, 'pings keep a healthy stream alive');

  stop();
  ok(FakeES.all.at(-1)!.closed, 'cleanup closes the stream');
  const total = FakeES.all.length; await sleep(1500);
  ok(FakeES.all.length === total, 'no reconnect after cleanup');

  // 401 on ticket -> stop retrying
  FakeES.all.length = 0; ticketStatus = 401; ticketCalls = 0;
  const stop2 = startRealtimeStream(() => {}, () => {}, { getToken: () => 'T', getBaseUrl: () => 'http://x', fetchFn, EventSourceCtor: FakeES, random: () => 0.5 });
  await sleep(1600);
  ok(ticketCalls === 1 && FakeES.all.length === 0, '401 (expired session) stops retrying instead of hammering the server');
  stop2();

  // ticket endpoint down (502) -> keeps retrying
  FakeES.all.length = 0; ticketStatus = 502; ticketCalls = 0;
  const stop3 = startRealtimeStream(() => {}, () => {}, { getToken: () => 'T', getBaseUrl: () => 'http://x', fetchFn, EventSourceCtor: FakeES, random: () => 0.5 });
  await sleep(2200);
  ok(ticketCalls >= 2, '502 during redeploy -> retries with backoff');
  stop3();

  console.log(`\nREALTIME CLIENT: ${passed} PASSED, ${failed} FAILED`);
  process.exit(failed ? 1 : 0);
})();
