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

await request('purchase_orders',admin,{project_id:id,po_number:'PO-101',vendor:'Test vendor',trade:'HVAC',description:'Fixture',amount:75,order_date:'2026-05-04'});
await request('boq_items',admin,{project_id:id,item_number:'E-01',description:'Cable',unit:'m',tender_quantity:20,tender_rate:5,tender_amount:100,installed_quantity:7,certified_quantity:3,discipline:'Electrical'});
const {chromium}=await import('./qa/node_modules/playwright-core/index.mjs');const browser=await chromium.launch({channel:'chrome'});const errors=[];
async function walk(role){const username='fixture'+role.toLowerCase();await request('users',admin,{username,name:role+' Tester',role,password,project_ids:[id,created.id]});const token=await login(username);await request('me/password',token,{current_password:password,new_password:'Next!'+crypto.randomUUID()},'PUT');
const page=await browser.newPage({viewport:{width:1440,height:950}});page.setDefaultTimeout(5800);let current='Home';
page.on('pageerror',err=>{errors.push([role,current,err.message.slice(0,100)]);console.log('ERROR',role,current,err.message.slice(0,100))});page.on('response',r=>{if(r.status()>=400&&r.url().startsWith(base)){console.log('HTTP',role,current,r.status(),new URL(r.url()).pathname);errors.push([role,current,r.status()])}});
await page.addInitScript(tok=>localStorage.setItem('mep_token',tok),token);await page.goto(base.slice(0,-4));const selector=page.locator('#sidebar-project-select'); await selector.selectOption(id);
const main=page.locator('main').last();
const check=async label=>{await delay(400);console.log('CHECK',role,label,(await main.innerText()).replaceAll('\n',' ').slice(0,250));await page.setViewportSize({width:390,height:844});await delay(120);const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);if(overflow>2) errors.push([role,label,overflow]);await page.setViewportSize({width:1440,height:950});};
await check('Home');await main.getByText('Open project',{exact:false}).first().click();await check('Overview');await main.getByText('Completed by trade',{exact:false}).first().waitFor();
await main.getByRole('button',{name:'Hierarchy',exact:true}).first().click();await check('Hierarchy');
const open=async label=>{current=label;await page.locator('[title="Jump to module (Ctrl+K)"]').click();await page.locator('[aria-label="Module Command Palette"]').getByText(label,{exact:true}).first().click();await page.locator('[aria-label=Breadcrumb]').getByText(label,{exact:true}).waitFor();await check(label)};
for(const label of ['BOQ & Costs','Material Orders','Inventory','Delivery Risks','Variations & Claims','Selections & Allowances',...(role==='Admin'?['Payroll & Timesheets']:[])]){
await open(label);
if(label==='BOQ & Costs'){
await main.getByText('Cable',{exact:true}).first().waitFor();
await main.getByRole('button',{name:/Uncertified/}).click();
console.log('CHECK',role,'Uncertified', (await main.innerText()).slice(0,600).replaceAll('\n',' '));
assert.match(await main.innerText(),/Uncertified · 1 · USD 20.00/);assert.match(await main.innerText(),/Certified · USD 15.00/);await main.getByText('Clear filters').click();await main.getByLabel('BOQ trade').selectOption({label:'Electrical'});
await main.getByRole('button',{name:/No rate/}).click();await main.getByText('No matching lines').waitFor();
await main.getByText('Clear filters').click();await main.getByText('Cable',{exact:true}).first().waitFor();
}
if(label==='Inventory'){
await main.getByLabel('Search inventory').fill('wire');await main.getByRole('button',{name:'Low stock',exact:true}).click();
await main.getByText('No matching items').waitFor();
}
if(label==='Material Orders'){
const query=main.getByLabel('Search orders and requests');await query.fill('zzzz');await main.getByText('No matching orders').waitFor();await query.fill('Test vendor');await main.getByText(/PO-101/).first().waitFor();
}}
if(role==='ProjectManager')assert.equal(await main.getByText('Payroll & Timesheets').count(),0);
console.log('CHECK',role,'complete');
}
try{const results=await Promise.allSettled(['Admin','ProjectManager'].map(walk));for(const result of results)if(result.status==='rejected'){console.log('ERROR',result.reason);errors.push('failure')}assert.deepEqual(errors,[])}finally{await browser.close();}
} finally {
  if (server.exitCode === null) {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await stopped;
  }
  rmSync(temp, { recursive: true, force: true });
}

