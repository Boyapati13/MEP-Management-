// Live real-time (SSE) verification against a RUNNING server on :3000 (self-seeding, cleans up).
import http from 'http';
const RUN = Date.now().toString(36);
let passed = 0, failed = 0;
const ok = (c: boolean, d: string, x?: any) => { if (c) { console.log(`  [PASS] ${d}`); passed++; } else { console.error(`  [FAIL] ${d}`, x ?? ''); failed++; } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
function call(path: string, method = 'GET', body: any = null, token: string | null = null): Promise<{ status: number; body: any }> {
  return new Promise((res, rej) => {
    const d = body ? JSON.stringify(body) : null;
    const r = http.request({ hostname: '127.0.0.1', port: 3000, path, method, headers: { 'Content-Type': 'application/json', ...(d ? { 'Content-Length': Buffer.byteLength(d) } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) } }, rs => {
      let b = ''; rs.on('data', c => b += c); rs.on('end', () => { let p; try { p = JSON.parse(b) } catch { p = b } res({ status: rs.statusCode || 500, body: p }) });
    });
    r.on('error', rej); if (d) r.write(d); r.end();
  });
}
function openStream(pathAndQuery: string, token?: string) {
  const evs: { t: number; data: any }[] = []; let status = 0, ended = false, pings = 0;
  const r = http.request({ hostname: '127.0.0.1', port: 3000, path: pathAndQuery, headers: token ? { Authorization: 'Bearer ' + token } : {} }, rs => {
    status = rs.statusCode || 0; let buf = '';
    rs.on('data', c => { buf += c; let i; while ((i = buf.indexOf('\n\n')) >= 0) { const f = buf.slice(0, i); buf = buf.slice(i + 2); if (f.startsWith('event: ping')) pings++; else if (f.startsWith('data: ')) try { evs.push({ t: performance.now(), data: JSON.parse(f.slice(6)) }) } catch { } } });
    rs.on('end', () => { ended = true }); rs.resume();
  });
  r.on('error', () => { ended = true }); r.end();
  return { evs, get status() { return status }, get ended() { return ended }, close: () => r.destroy(), mutations: () => evs.filter(e => e.data.type === 'mutation') };
}
const task = (token: string, project_id: string, title: string) => call('/api/tasks', 'POST', { project_id, title, trade: 'HVAC', start_date: '2026-09-10', end_date: '2026-09-24', progress: 0, status: 'Not Started' }, token);

(async () => {
  console.log('MEP REAL-TIME (SSE) SUITE');
  const adm = (await call('/api/login', 'POST', { username: 'admin', password: 'ChangeMe123!' })).body.token;
  if (!adm) { console.error('cannot log in as bootstrap admin'); process.exit(1); }
  const mkProj = async (n: string) => (await call('/api/projects', 'POST', { name: `RT ${n} ${RUN}`, client: 'c', status: 'Active', start_date: '2026-01-01', end_date: '2026-12-31', budget: 1 }, adm)).body.id;
  const pA = await mkProj('A'), pB = await mkProj('B');
  const users: string[] = [];
  const mk = async (role: string, tag: string, projects: string[]) => {
    const u = `rt_${role}_${tag}_${RUN}`.toLowerCase(), pw = `Rt${RUN}!pw9`;
    const c = await call('/api/users', 'POST', { username: u, name: `${role} ${tag}`, password: pw, role, project_ids: projects }, adm);
    if (c.body?.id) users.push(c.body.id);
    const l = await call('/api/login', 'POST', { username: u, password: pw });
    if (!l.body?.must_change_password) throw Error('Expected first login challenge for ' + role);
    const changed = await call('/api/me/password', 'PUT', {
      current_password: pw, new_password: crypto.randomUUID(),
    }, l.body.token);
    if (changed.status !== 200) throw Error('Could not activate ' + role);
    return { id: c.body?.id as string, token: l.body?.token as string, created: c.status === 201 };
  };
  const pmA = await mk('ProjectManager', 'a', [pA]), pmB = await mk('ProjectManager', 'b', [pB]);
  const se = await mk('SiteEngineer', 'a', [pA]), sup = await mk('SiteSupervisor', 'a', [pA]);
  const cl = await mk('Client', 'a', [pA]), sub = await mk('Subcontractor', 'a', [pA]);
  ok([pmA, pmB, se, sup, cl, sub].every(u => u.created && u.token), 'fixture users created and logged in');

  console.log('Section 1: stream authentication');
  const noAuth = openStream('/api/events/stream'); await sleep(300);
  ok(noAuth.status === 401, 'stream without credentials -> 401', noAuth.status);
  const t1 = await call('/api/events/ticket', 'POST', {}, null);
  ok(t1.status === 401, 'ticket endpoint requires auth');
  const tk = await call('/api/events/ticket', 'POST', {}, pmA.token);
  ok(tk.status === 200 && typeof tk.body.ticket === 'string' && tk.body.ticket.length >= 24, 'authenticated user receives a ticket');
  const viaTicket = openStream(`/api/events/stream?ticket=${tk.body.ticket}`); await sleep(300);
  ok(viaTicket.status === 200, 'stream opens with ticket only (no Authorization header)');
  const reuse = openStream(`/api/events/stream?ticket=${tk.body.ticket}`); await sleep(300);
  ok(reuse.status === 401, 'ticket is single-use (replay -> 401)');
  const bogus = openStream('/api/events/stream?ticket=not-a-real-ticket'); await sleep(300);
  ok(bogus.status === 401, 'forged ticket -> 401');
  bogus.close(); reuse.close();

  console.log('Section 2: delivery, latency and scoping');
  const S = { adm: openStream('/api/events/stream', adm), pmA: viaTicket, se: openStream('/api/events/stream', se.token), sup: openStream('/api/events/stream', sup.token), pmB: openStream('/api/events/stream', pmB.token), cl: openStream('/api/events/stream', cl.token), sub: openStream('/api/events/stream', sub.token) };
  await sleep(500);
  const lat: number[] = [];
  for (let i = 0; i < 15; i++) {
    const n = S.pmA.mutations().length, t0 = performance.now();
    await task(adm, pA, `rt ${i}`);
    const dl = performance.now() + 2000; while (S.pmA.mutations().length === n && performance.now() < dl) await sleep(2);
    if (S.pmA.mutations().length > n) lat.push(S.pmA.mutations().at(-1)!.t - t0);
  }
  lat.sort((a, b) => a - b); await sleep(300);
  ok(lat.length === 15, 'ProjectManager receives every mutation in own project (15/15)', lat.length);
  ok(lat.length > 0 && lat[Math.floor(lat.length / 2)] < 250, `median mutation->push latency < 250ms (p50 ${lat[Math.floor(lat.length / 2)]?.toFixed(1)}ms, max ${lat.at(-1)?.toFixed(1)}ms)`);
  ok(S.se.mutations().length >= 15, 'SiteEngineer in project receives events');
  ok(S.sup.mutations().length >= 15, 'SiteSupervisor in project receives events');
  ok(S.adm.mutations().length >= 15, 'Admin receives events');
  ok(S.pmB.mutations().length === 0, 'ProjectManager of ANOTHER project receives nothing (isolation)');
  ok(S.cl.mutations().length === 0, 'Client receives no push events (fail-closed by design)');
  ok(S.sub.mutations().length === 0, 'Subcontractor receives no push events (fail-closed by design)');
  const pmEv = S.pmA.mutations()[0]?.data || {};
  ok(!('recordId' in pmEv) && !('userId' in pmEv) && !('title' in pmEv) && !('newValue' in pmEv), 'non-admin payload is a content-free invalidation hint', Object.keys(pmEv));
  ok(pmEv.projectId === pA && pmEv.module === 'tasks', 'hint names only project and module');

  console.log('Section 3: session revocation');
  await call('/api/logout', 'POST', {}, se.token);
  await task(adm, pA, 'after revoke'); await sleep(400);
  ok(S.se.ended, 'logged-out user\'s stream is closed by the server on next event');

  Object.values(S).forEach(s => s.close());
  for (const id of users) await call('/api/users/' + id, 'DELETE', null, adm);
  for (const p of [pA, pB]) await call('/api/projects/' + p, 'DELETE', null, adm);
  console.log(`\nREAL-TIME SUITE: ${passed} PASSED, ${failed} FAILED`);
  process.exit(failed ? 1 : 0);
})();
