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
  const registerErrors = [];
  for (const [role, auth] of [['Admin',admin],['ProjectManager',manager]]) {
    const p = await request('projects', auth, {name:role+' acceptance', client:'Test client', currency:'EUR',status:'Active',start_date:'2026-01-01',end_date:'2026-12-31'});
    const day = '2026-05-04';
    const title = role+' test';
    const trade = 'Electrical';
    const models = {
      project_updates:{title,category:'Daily Site Log',content:'Daily review',trade},
      rfis:{number:'RFI-101',subject:title,question:'Confirm route',trade,priority:'Medium',date_raised:day},
      submittals:{number:'SUB-101',title,item:'Cable',trade,manufacturer:'Test supplier',revision:'01'},
      punchlist:{item:title,description:'Mark tray',trade,location:'Level 1',priority:'Medium',date_raised:day},
      dailylogs:{date:day,log_date:day,trade,notes:title,workers_count:2},
      documents:{name:title,category:'Drawing',visibility:'Internal',revision:'01',date_added:day},
      costs:{category:trade,description:title,planned:200,actual:125,date_logged:day},
      boq_items:{item_number:'E-01',description:title,unit:'m',tender_quantity:20,tender_rate:5,tender_amount:100,discipline:trade},
      change_orders:{number:'V-101',title,trade,reason:'Revision',cost_impact:75,date_raised:day},
      purchase_orders:{po_number:'PO-101',vendor:'Test vendor',trade,description:title,amount:75,order_date:day},
      safety_incidents:{date:day,trade,incident_type:'Observation',severity:'Low',description:title},
      inspections:{title,date:day,trade,inspection_type:'Visual',inspector:'Test engineer',location:'Level 1'},
      meeting_minutes:{date:day,meeting_type:'Site review',subject:title,notes:'Fixture'},
      timesheets:{date:day,worker:'Fixture',trade,task:title,hours:4},
      equipment:{name:title,type:'Meter',status:'Available'},
      wbs_items:{code:'E01',name:title,level:1,discipline:trade,active:1},
      material_requests:{item:title,material:title,quantity:4,unit:'pcs',discipline:trade,required_date:day},
      risks:{risk_no:'R-101',title,category:'Design',probability:2,impact:3,owner:'Project Manager'},
      project_actions:{action_no:'A-101',title,priority:'Medium',status:'Open',due_date:day},
      project_decisions:{decision_no:'D-101',title,decision_taken:'Use approved drawing',decision_date:day},
      ncrs:{number:'N-101',description:title,location:'Level 1',raised_date:day},
      commissioning_tests:{system:trade,subsystem:'Lighting',equipment:'Fitting',test_type:'Functional'},
      handover_items:{system:trade,item_type:'Manual',description:title,required:1},
      work_packages:{name:title,code:'WP01',discipline:trade,status:'Active'},
      tasks:{title,trade,status:'Not Started',start:day,end:'2026-05-08'},
      sites:{name:title,city:'Test city',latitude:35.8,longitude:14.4},
      workers:{name:title,trade},
      clarifications:{title,question_text:'Confirm access',type:'Technical'}
    };
    let count=0;
    for(const [moduleName,body] of Object.entries(models)) {
      try {
        const createdRow = await request(moduleName,auth,{...body,project_id:p.id});
        const list = await request(moduleName+'?project_id='+p.id,auth);
        assert.ok(createdRow.id && Array.isArray(list) && list.some(item=>item.id===createdRow.id),moduleName+' record missing from list');
        const other = await request(moduleName+'?project_id='+created.id,auth);
        assert.ok(!other.some(item=>item.id===createdRow.id),moduleName+' record leaked to other project');
        count++;
      } catch(err) {console.log('FAIL',role,moduleName,err.message.slice(0,125));registerErrors.push([role,moduleName]);}
    }
    console.log('WALK',role,count,'register create/list/switch tests');
  }
  assert.deepEqual(registerErrors,[]);
} finally {
  if (server.exitCode === null) {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await stopped;
  }
  rmSync(temp, { recursive: true, force: true });
}

