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

  const company = await request('companies', admin, { name: 'Test contractor', type: 'Main Contractor', status: 'Active' });
  await request('users', admin, { username: 'package_manager', name: 'Package Manager', role: 'ProjectManager',
    company_id: company.id, password });
  const manager = await login('package_manager');
  const created = await request('projects', manager, { name: 'Package site', client: 'Test client', currency: 'EUR' });
  assert.ok((await request('projects', manager)).some(row => row.id === created.id));
  const supervisors = await request('projects/' + created.id + '/task-supervisors', manager);
  assert.ok(supervisors.some(user => user.name === 'Package Manager'));
  assert.ok(supervisors.every(user => !('email' in user) && !('username' in user)));
  const workPackage = await request('work_packages', manager, { project_id: created.id, name: 'Pipework', code: 'P1', discipline: 'Plumbing' });
  const task = await request('tasks', manager, { project_id: created.id, work_package_id: workPackage.id,
    title: 'Install valves', trade: 'Plumbing', status: 'Not Started', progress: 0 });
  await request('tasks/' + task.id, manager, { status: 'In Progress', progress: 10 }, 'PUT');
  await request('projects/' + created.id + '/messages', manager, { channel: 'team', subject: 'Progress',
    body: 'Valve delivery confirmed', linked_item_type: 'tasks', linked_item_id: task.id });
  for (const token of [admin, manager]) {
    const details = await request('work_packages/' + workPackage.id + '/command-center', token);
    assert.equal(details.work_package.currency, 'EUR');
    assert.equal(details.tasks[0].id, task.id);
    const activity = await request('chatter/tasks/' + task.id + '?project_id=' + created.id, token);
    assert.ok(activity.some(entry => entry.kind === 'status_change' && entry.summary.includes('In Progress')));
    assert.ok(activity.some(entry => entry.kind === 'message' && entry.summary.includes('Valve delivery confirmed')));
  }
  console.log('PASS company project access, work package tasks, history and notes');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome' });
  const errors = [];
  const labels = ["Home","Projects","Work Packages","BOQ & Costs","Selections & Allowances","Material Orders","Inventory","Delivery Risks","Variations & Claims","Payroll & Timesheets","Schedule","Messages","Attendance","Employees","Assignments","Site Instructions","Clock In / Out","Attendance Exceptions","Shifts","Leave","Leave Approvals","Daily Logs","Progress","Sites","Equipment","Inbox","Drawings & Documents","Submittals","RFIs","Inspections","Non-Conformances","Field Notes","Snags","Commissioning","Handover","Risks","Actions","Decisions","Profile","Setup","Companies","Users","Activity History"];
  const second = await request('projects',admin,{name:'Second site',status:'Active',start_date:'2026-01-01',end_date:'2026-12-31'});
  async function walk(role) {
    const username = 'fixture' + role.toLowerCase();
    await request('users',admin,{username, name:role+' Tester', role, password, project_ids:[id,second.id]});
    const token = await login(username);
    await request('me/password',token,{current_password:password,new_password:'Next!'+crypto.randomUUID()},'PUT');
    const page = await browser.newPage({viewport:{width:1440,height:950}});
    page.setDefaultTimeout(4500);
    let current = 'Home';
    page.on('pageerror', err => {console.log('ERROR',role,current,err.message.slice(0,120));errors.push([role,current,'crash']);});
    page.on('response', r => {if (r.status()>=400 && r.url().startsWith(base)) {
      console.log('HTTP',role,current,r.status(),new URL(r.url()).pathname);
      errors.push([role,current,r.status()]);
    }});
    await page.addInitScript(tok=>localStorage.setItem('mep_token',tok),token);
    const open = async label=>{
      current = label;
      await page.locator('[title="Jump to module (Ctrl+K)"]').click();
      await page.locator('[aria-label="Module Command Palette"]').getByText(label,{exact:true}).first().click();
      await page.locator('[aria-label=Breadcrumb]').getByText(label,{exact:true}).waitFor();
    };
    const selector = page.locator('#sidebar-project-select');
    const url = base.slice(0,-4);
    await page.route('**/api/projects',route=>route.fulfill({json:[]}));
    await page.goto(url);
    await open('Work Packages');
    await page.getByText('No projects available.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'New Project',exact:true}).first().waitFor();
    console.log('CHECK',role,'empty projects', (await page.locator('body').innerText()).slice(-155).replaceAll('\n',' '));
    await page.unroute('**/api/projects');
    await page.reload();
    await selector.selectOption(id);
    let count = 0;
    for(const label of labels){
      if(role==='ProjectManager' && ['Activity History','Payroll & Timesheets','Users'].includes(label))continue;
      try{
        await open(label);
        await delay(330);
        let body = await page.locator('body').innerText();
        if (/Loading[. …]|animate-spin/i.test(body) || await page.locator('main .animate-spin').count()) {
          await delay(1200);
          body = await page.locator('body').innerText();
        }
        if (/Workspace View Interrupted|something went wrong|unexpected application error|application crashed|Loading[. …]/i.test(body) || await page.locator('main .animate-spin').count()) throw Error('Contents stalled: '+body.slice(-140).replaceAll('\n',' '));
        if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2)) throw Error('overflow');
        console.log('VIEW',role,label,(await page.locator('h1,h2').allTextContents()).join(' ').slice(0,74));
        count++;
      }catch(e){console.log('FAIL',role,label,e.message.slice(0,180));errors.push([role,label]);await page.keyboard.press('Escape');}
    }
    console.log('WALK',role,count);
    const button = name=>page.getByRole('button',{name,exact:true});
    const scenario = async () => {
      await open('Work Packages');
      await selector.selectOption('');
      await page.getByLabel('Choose a project',{exact:true}).selectOption(second.id);
      await page.getByText('No work packages on this project.',{exact:true}).waitFor();
      console.log('CHECK',role,'project picker + empty package list');
      await selector.selectOption(id);
      await button('New work package').click();
      const name = role+' Pipework';
      await page.getByLabel('Package code').fill('P-'+role);
      await page.getByLabel('Package name').fill(name);
      await page.getByLabel('Trade',{exact:true}).fill('HVAC');
      await button('Save package').click();
      const row = page.getByRole('listitem').filter({hasText:name});
      await row.waitFor();
      await row.getByRole('button',{name:'Add task'}).click();
      await page.getByLabel('Task title').fill(role+' Install pipes');
      await button('Create Task').click();
      await page.getByLabel('Task title').waitFor({state:'hidden'});
      await row.getByText('1 task',{exact:true}).waitFor();
      console.log('CHECK',role,'create package + linked task');
      await row.getByText(name,{exact:false}).first().click();
      const dialog=page.getByRole('dialog',{name,exact:true});
      await dialog.waitFor();
      for(const tab of ['Overview & Hierarchy','Progress Claims','Active Blockers','Procurement','Tasks']) {
        await dialog.getByRole('button',{name:new RegExp('^'+tab)}).click();
      }
      await dialog.getByText(role+' Install pipes',{exact:true}).click();
      await page.getByLabel('Team note',{exact:true}).fill(role+' Site note');
      await button('Post').click();
      await page.getByText(role+' Site note',{exact:false}).first().waitFor();
      await page.getByLabel('Task title').fill(role+' Pipework update');
      await page.getByLabel('Task status').selectOption('In Progress');
      await button('Update Task').click();
      await page.getByLabel('Task title').waitFor({state:'hidden'});
      await row.getByText(name,{exact:false}).first().click();
      await dialog.getByRole('button',{name:/^Tasks/}).click();
      await dialog.getByText(role+' Pipework update',{exact:true}).waitFor();
      await dialog.getByText(role+' Pipework update',{exact:true}).click();
      await page.getByText(/Stage changed: .*In Progress/).first().waitFor();
      await page.getByText(role+' Site note',{exact:false}).first().waitFor();
      await button('Close task').click();
      console.log('CHECK',role,'five package tabs + note + status + edit task persisted');
      await selector.selectOption(second.id);
      await page.getByText('No work packages on this project.',{exact:true}).waitFor();
      assert.equal(await row.count(),0);
      await page.route('**/api/work_packages?*',route=>route.abort(),{times:1});
      await button('Refresh').click();
      await button('Retry').click();
      await page.getByText('No work packages on this project.',{exact:true}).waitFor();
      console.log('CHECK',role,'project isolation + failed request retry');
      await selector.selectOption(id);
      await row.waitFor();
      await button('Project details').click();
      await page.getByText(/Sites & Packages Register/).first().click();
      await page.getByText(name,{exact:true}).first().click();
      await dialog.waitFor();
      await dialog.getByRole('button',{name:'Close',exact:true}).click();
      console.log('CHECK',role,'project register opens work package');
      await open('Work Packages');
      await row.waitFor();
      await page.route('**/api/work_packages?*',async route=>{
        await delay(17500);
        await route.abort().catch(()=>{});
      }, {times:1});
      await button('Refresh').click();
      await button('Retry').waitFor({timeout:18000});
      await button('Retry').click();
      await row.waitFor();
      console.log('CHECK',role,'timeout and successful recovery');
      await page.setViewportSize({width:390,height:844});
      await row.getByText(name,{exact:false}).first().click();
      await dialog.getByRole('button',{name:/^Procurement/}).click();
      await dialog.getByRole('button',{name:'Close',exact:true}).click();
      await page.setViewportSize({width:1440,height:950});
      console.log('CHECK',role,'mobile package detail');
      await page.locator('[title="Create New Project"]').first().click();
      await page.getByLabel('Project name',{exact:true}).fill('New project '+role);
      await page.getByLabel('Client name',{exact:true}).fill('Contract client');
      await button('Create project').click();
      await page.getByText(/Sites & Packages Register/).first().waitFor();
      await open('Work Packages');
      await page.getByText('No work packages on this project.',{exact:true}).waitFor();
      assert.equal(await selector.locator('option:checked').innerText(),'New project '+role);
      await page.locator('[title="Create New Project"]').first().click();
      assert.equal(await page.getByLabel('Project name',{exact:true}).inputValue(),'');
      await button('Cancel').last().click();
      console.log('CHECK',role,'new project selected, blank next form');
    };
    try { await scenario(); } catch(e) {console.log('FAIL',role,e.message.slice(0,320), (await page.locator('body').innerText()).slice(-600).replaceAll('\n',' '));errors.push([role,'scenario']);}
    await page.close();
  }
  try {
    await Promise.all(['Admin','ProjectManager'].map(walk));
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
} finally {
  if (server.exitCode === null) {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await stopped;
  }
  rmSync(temp, { recursive: true, force: true });
}

