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
  // This suite runs only with disposable fixture accounts in the isolated local server.
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({channel: 'chrome', headless: true});
  const failures = [];
  try {
    for (const [role, tabs] of Object.entries({
      Admin: ["Home","Projects","Work Packages","BOQ & Costs","Selections & Allowances","Material Orders","Inventory","Delivery Risks","Variations & Claims","Payroll & Timesheets","Schedule","Messages","Attendance","Employees","Assignments","Site Instructions","Clock In / Out","Attendance Exceptions","Shifts","Leave","Leave Approvals","Daily Logs","Progress","Sites","Equipment","Inbox","Drawings & Documents","Submittals","RFIs","Inspections","Non-Conformances","Field Notes","Snags","Commissioning","Handover","Risks","Actions","Decisions","Profile","Setup","Companies","Users","Activity History"],
      Client: ['Executive Summary','Selections & Approvals','Master Programme','Site Progress','Published Documents','Client Clarifications'],
      Subcontractor: ['Work packages','Tasks','Technical queries','Site Progress','Change requests'],
      Worker: ['Today','Punch Clock','Tasks','Instructions','Leave']
    })) {
      const username = 'fixture' + role.toLowerCase();
      const account = await request('users', admin, { username, name: role + ' Tester', role, password, project_ids: [id] });
      if (role === 'Worker') {
        const fixture = await request('workers', admin, {project_id:id, name:'Fixture', user_id:account.id, site_id:site.id});
        await request('worker_assignments',admin,{project_id:id,worker_id:fixture.id,site_id:site.id});
      }
      const page = await browser.newPage({viewport: role === 'Worker' ? {width:390,height:844} : {width:1440,height:950}});
      page.setDefaultTimeout(3000);
      let current = role;
      page.on('pageerror', err => failures.push([current,err.message.slice(0,100)]));
      page.on('response', r => {
        if (r.status()>=400 && r.url().startsWith(base)) { failures.push([role,current,r.status(),new URL(r.url()).pathname]); console.log('HTTP',role,current,r.status(),new URL(r.url()).pathname); }
      });
      await page.goto(base.slice(0,-4));
      await page.locator('#mep-login-username').fill(username);
      await page.locator('#mep-login-password').fill(password);
      await page.locator('button[type=submit]').click();
      await page.locator('#mep-login-username').waitFor({state:'hidden',timeout:8000});
      if (await page.locator('input[autocomplete=new-password]').count()) {
        await page.locator('input[autocomplete=current-password]').fill(password);
        await page.locator('input[autocomplete=new-password]').fill('Next!' + crypto.randomUUID());
        await page.locator('button[type=submit]').click();
      }
      await delay(700);
      console.log('START',role,(await page.locator('body').innerText()).slice(0,95));
      for (const label of tabs) {
        current = label;
        try {
          if (role === 'Admin') {
            await page.locator('[title="Jump to module (Ctrl+K)"]').click();
            const palette = page.locator('[aria-label="Module Command Palette"]');
            await palette.getByText(label,{exact:true}).first().click();
            await page.locator('[aria-label=Breadcrumb]').getByText(label,{exact:true}).waitFor();
          } else if (role==='Worker') {
            await page.locator('nav').getByRole('button',{name:label,exact:true}).click();
            if(label==='Punch Clock') await page.getByText('PUNCH IN',{exact:true}).first().waitFor();
          } else await page.getByRole('button',{name:label,exact:true}).first().click();
          if(role==='Subcontractor' && ['Technical queries','Change requests'].includes(label)) {
            await page.getByRole('button',{name:label==='Technical queries'?'New query':'New request',exact:true}).click();
            await page.getByLabel('Subject').fill('Review '+label);
            await page.getByLabel('Details').fill('Fixture');
            await page.getByRole('button',{name:'Submit',exact:true}).click();
            await page.locator('summary').filter({hasText:'Review '+label}).waitFor();
            console.log('PASS submit', label);
          }
          await delay(350);
          const body = await page.locator('body').innerText();
          if (/something went wrong|unexpected application error|application crashed/i.test(body)) throw Error('Crash');
          console.log('PANEL',role,label,'heading:',(await page.locator('h1,h2').allTextContents()).slice(-2).join(' ').slice(0,100), 'overflow:',await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2));
          if (role === 'Admin' && label === 'Assignments') {
            await page.getByText('New Assignment',{exact:true}).click();
            await page.getByRole('dialog').getByLabel('Worker',{exact:true}).waitFor();
            await page.keyboard.press('Escape');
          }
          if (role === 'Admin' && label === 'Messages') {
            await page.setViewportSize({width:390,height:844});
            await page.getByText('Delivery',{exact:true}).first().click();
            await page.locator('#reply-box').fill('Unsaved draft');
            await page.getByText('Back to conversations').click();
            await page.getByText('Team',{exact:true}).last().click();
            assert.equal(await page.locator('#reply-box').inputValue(), '');
            await page.getByText('Back to conversations').click();
            await page.getByText('Delivery',{exact:true}).first().click();
            assert.equal(await page.locator('#reply-box').inputValue(), 'Unsaved draft');
            console.log('PASS mobile conversation switch');
          }
          if (role==='Client' && label==='Published Documents') await page.getByText('Download',{exact:true}).first().waitFor();
        } catch (e) {
          failures.push([role,label,e.message.slice(0,130)]);
          console.log('FAILED',role,label,e.message.slice(0,650));
          await page.keyboard.press('Escape');
          if (failures.length > 6) break;
        } finally {
          if (role === 'Admin') await page.setViewportSize({width:1440,height:950});
        }
      }
      await page.close();
    }
  } finally { await browser.close(); }
  assert.deepEqual(failures, []);
} finally {
  if (server.exitCode === null) {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await stopped;
  }
  rmSync(temp, { recursive: true, force: true });
}

