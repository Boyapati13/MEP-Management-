import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const temp = mkdtempSync(join(tmpdir(), 'panel-test-'));
const password = 'Test!' + crypto.randomUUID();
const port = 35000 + Math.floor(Math.random() * 15000);
const server = spawn(process.execPath, [process.env.MEP_TEST_SERVER_ARTIFACT || 'dist/server.cjs'], {
  env: { ...process.env, NODE_ENV: 'production', PORT: String(port), MEP_DB_PATH: join(temp, 'test.db'),
    GEMINI_API_KEY: '', MEP_BOOTSTRAP_ADMIN_PASSWORD: password },
  stdio: ['ignore', 'ignore', 'inherit']
});
const base = 'http://127.0.0.1:' + port + '/api/';
async function request(path, token, body, method = body ? 'POST' : 'GET') {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json',
    ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
  const result = await response.json();
  assert.ok(response.ok, path + ' ' + response.status + ' ' + result.error);
  return result;
}
try {
  for (let n = 0; n < 80; n++) {
    if (server.exitCode !== null) throw Error('Test server exited');
    if (await fetch(base + 'ready').then(r => r.ok).catch(() => false)) break;
    await delay(250);
  }
  const login = async username => (await request('login', null, { username, password })).token;
  const admin = await login('admin');
  const { id } = await request('projects', admin, { name: 'Panel test', client: 'Client', status: 'Active',
    start_date: '2026-01-01', end_date: '2026-12-31', budget: 1200 });
  await request('users', admin, { username: 'reviewer', name: 'Reviewer', role: 'Client', password, project_ids: [id] });
  const client = await login('reviewer');
  const project = 'projects/' + id;
  const inbox = project + '/messages';
  await request(inbox, admin, { channel: 'team', subject: 'Team', body: 'Internal update' });
  const thread = await request(inbox, admin, { channel: 'client', subject: 'Delivery', body: 'Please confirm' });
  const stats = await request(inbox + '/stats', client);
  assert.equal(stats.total, 1);
  assert.equal(stats.byChannel.client.unread, 1);
  assert.equal((await request(inbox + '/stats', admin)).unread, 0);
  await request(inbox + '/' + thread.id + '/read', client, {}, 'PATCH');
  assert.equal((await request(inbox, client))[0].is_unread, 0);
  await request(inbox + '/' + thread.id + '/replies', client, { body: 'Tuesday' });
  assert.equal((await request(inbox + '?search=Tuesday', admin))[0].id, thread.id);
  assert.equal((await request(inbox + '/stats', admin)).unread, 1);
  assert.equal((await request(inbox + '/stats', client)).unread, 0);
  console.log('PASS channels, personal unread, read, reply, search');
  const site = await request('sites', admin, { project_id: id, name: 'Site', latitude: 35.8, longitude: 14.4 });
  const worker = await request('workers', admin, { project_id: id, name: 'Worker', trade: 'Electrical' });
  await request('worker_assignments', admin, { worker_id: worker.id, project_id: id, site_id: site.id, role_on_site: 'Electrician' });
  assert.equal((await request('worker_assignments?project_id=' + id, admin))[0].worker_name, 'Worker');
  console.log('PASS assignment and roster');
  const data = 'data:application/pdf;base64,JVBERi0=';
  const doc = await request('documents', admin, { project_id: id, name: 'Plan', category: 'Drawing',
    attachment_name: 'plan.pdf', attachment_data: data });
  const drawing = 'documents/' + doc.id;
  await request(drawing + '/markup-shapes', admin, { shapes: [] }, 'PUT');
  assert.equal((await request(drawing + '/revisions', admin)).document.id, doc.id);
  await request(drawing, admin, { visibility: 'Client' }, 'PUT');
  assert.equal((await request(project + '/client-summary', client)).published_documents[0].has_file, 1);
  assert.equal((await request(project + '/client-documents/' + doc.id, client)).attachment_data, data);
  console.log('PASS revisions, markup, published document download');
  const category = await request(project + '/selections/categories', admin, { name: 'Light', trade: 'Electrical', allowance_amount: 200 });
  const path = 'selections/categories/' + category.id;
  const option = await request(path + '/choices', admin, { title: 'Lamp', quantity: 1, unit_price: 210 });
  const approved = await request(path + '/select', client, { choice_id: option.id, lock_approval: true });
  assert.equal(approved.category.approved_by, 'Reviewer');
  assert.equal(approved.category.status, 'Approved');
  assert.ok(approved.category.signature_token);
  console.log('PASS client selections and approval');
  const answer = await request('copilot/ask', client, { project_id: id, question: 'Show project dates' });
  assert.match(answer.reply, /Panel test/);
  console.log('PASS project assistant');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const url = base.slice(0, -4);
    const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const guestRequests = [];
    guest.on('request', req => { if (req.url().startsWith(base)) guestRequests.push(req.url()); });
    await guest.addInitScript(() => {
      window.fieldHubRendered = [];
      new MutationObserver(() => {
        if (document.body) window.fieldHubRendered.push(document.body.innerText);
      }).observe(document, { subtree: true, childList: true });
    });
    await guest.goto(url);
    await guest.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    assert.equal(guestRequests.length, 0);
    const earlyFrames = await guest.evaluate(() => window.fieldHubRendered.join(' '));
    assert.doesNotMatch(earlyFrames, /Loading MEP Platform|Projects Portfolio|Contractor Document/);
    console.log('PASS mobile guest opens directly at sign-in without workspace requests');
    await guest.close();

    const expired = await browser.newPage();
    await expired.addInitScript(() => localStorage.setItem('mep_token', 'expired-test-token'));
    await expired.route('**/api/me', async route => {
      await delay(350);
      await route.fulfill({ status: 401, json: { error: 'Session expired' } }).catch(() => {});
    });
    await expired.goto(url);
    await expired.getByRole('heading', { name: 'Sign in', exact: true }).waitFor();
    assert.equal(await expired.evaluate(() => localStorage.getItem('mep_token')), null);
    console.log('PASS expired session returns to sign-in');
    await expired.close();

    await request('users', admin, { username: 'projectmanagerfixture', name: 'Project Manager Fixture', role: 'ProjectManager', password, project_ids: [id] });
    const projectManager = await login('projectmanagerfixture');
    const nextPassword = 'Test!' + crypto.randomUUID();
    await request('me/password', projectManager, { current_password: password, new_password: nextPassword }, 'PUT');
    assert.equal((await request('me', projectManager)).must_change_password, false);
    const signedIn = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    signedIn.setDefaultTimeout(6000);
    await signedIn.addInitScript(token => localStorage.setItem('mep_token', token), projectManager);
    await signedIn.goto(url);
    await signedIn.locator('[title="Jump to module (Ctrl+K)"]').click().catch(async error => {
      throw Error(error.message + '\n' + (await signedIn.locator('body').innerText()).slice(0, 400));
    });
    await signedIn.locator('[aria-label="Module Command Palette"]').getByText('Projects', { exact: true }).first().click();
    await signedIn.getByRole('heading', { name: 'Projects', exact: true }).waitFor();
    const upload = signedIn.getByRole('button', { name: 'Upload Contractor Document', exact: true });
    assert.equal(await upload.count(), 1);
    assert.doesNotMatch(await signedIn.locator('body').innerText(), /Smart Contractor Document Ingestion|Auto-Update Portal/);
    await upload.click();
    await signedIn.getByRole('heading', { name: 'Import contractor document', exact: true }).waitFor();
    await signedIn.getByText('PDF, Word, Excel, CSV or TXT', { exact: true }).waitFor();
    assert.equal(await signedIn.locator('input[type=file]').count(), 1);
    assert.doesNotMatch(await signedIn.locator('body').innerText(), /Multi-Portal Synchronization|Automatically creates/);
    console.log('PASS saved session, single project import action and concise upload dialog');
  } finally { await browser.close(); }
} finally {
  if (server.exitCode === null) {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await stopped;
  }
  rmSync(temp, { recursive: true, force: true });
}

