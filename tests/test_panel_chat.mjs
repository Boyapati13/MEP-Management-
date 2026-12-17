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
  const { id } = await request('projects', admin, { name: 'Panel test', currency:'EUR', client: 'Client', status: 'Active',
    start_date: '2026-01-01', end_date: '2026-12-31', budget: 1200 });
  await request('users', admin, { username: 'reviewer', name: 'Reviewer', role: 'Client', password, project_ids: [id] });
  const client = await login('reviewer');
  const project = 'projects/' + id;
  const report=await request('progress_reports/auto-compile',admin,{project_id:id,period_end:'2026-03-01'});
  assert.equal(report.period_start,'2026-02-23');
  assert.equal(report.manpower_peak,null);
  assert.equal(report.planned_progress_percent,null);
  assert.doesNotMatch(JSON.stringify(report),/on schedule|completed successfully|Zero lost/);
  await assert.rejects(request('progress_reports/auto-compile',client,{project_id:id}));
  const books=project+'/accounts';
  await assert.rejects(request(books,client));
  const currency=(await request(books,admin)).currency;
  const invoice={currency,action:'draft',kind:'Subcontractor',supplier:'Site crew',number:'S1',net:'100.10',vat:'18.02',due:'2026-12-01'};
  const bill=await request(books,admin,invoice);
  await assert.rejects(request(books,admin,{...invoice,number:'s1'}));
  const approval={currency,id:bill.id,action:'approve'};
  const part={...approval,action:'payment',amount:'100',reference:'TX1',paid_on:'2026-12-01',previous:0};
  await assert.rejects(request(books,admin,part));
  await request(books,admin,approval);
  await request(books,admin,part);
  await assert.rejects(request(books,admin,part));
  await assert.rejects(request(books,admin,{...part,previous:10000,amount:'18.13',reference:'TX2'}));
  await request(books,admin,{...part,previous:10000,amount:'18.12',reference:'TX2'});
  const forecast={currency,action:'forecast',remaining:'50',other:'10',version:0};
  await request(books,admin,forecast);
  await assert.rejects(request(books,admin,forecast));
  const summary=await request(books,admin);
  assert.equal(summary.bills[0].paid,11812);
  assert.equal(summary.cost,16010);
  assert.equal(summary.payments.length,2);
  console.log('PASS supplier bills, VAT, payment balance, forecast and replay checks');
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
  await request(drawing, admin, { visibility: 'Client', status: 'Approved' }, 'PUT');
  assert.equal((await request(project + '/client-summary', client)).published_documents[0].has_file, 1);
  assert.equal((await request(project + '/client-documents/' + doc.id, client)).attachment_data, data);
  const sharing=project+'/drawing-links';
  const currentDrawing=(await request(drawing+'/revisions',admin)).document;
  const createLink=()=>request(sharing,admin,{id:doc.id,action:'share',revision:String(currentDrawing.revision||'')});
  const firstUrl=base+'shared-drawing/'+(await createLink()).token;
  assert.equal(await (await fetch(firstUrl)).text(),'%PDF-');
  await request(sharing,admin,{id:doc.id,action:'revoke'});
  assert.equal((await fetch(firstUrl)).status,404);
  const oldUrl=base+'shared-drawing/'+(await createLink()).token;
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

  const postList=async (path,raw,confirm='',account=admin)=>{
    const data=new FormData();
    data.append('file',new Blob([raw]),'list.csv');
    if(confirm)data.append('confirm',confirm);
    const res=await fetch(base+path,{method:'POST',headers:{Authorization:'Bearer '+account},body:data});
    const result=await res.json();assert.ok(res.ok,path+' '+result.error);return result;
  };
  const uploadList=async (path,raw)=>{
    const review=await postList(path,raw);
    return postList(path,raw,review.token);
  };
  const people=project+'/employee-list', stock='warehouse/stock-list';
  const siteList=project+'/site-stock-list';
  const siteSheet='Item Code,Description,UOM,On Hand\nSITE99,Pump,ea,9';
  await assert.rejects(postList(siteList,siteSheet,'',client));
  await assert.rejects(postList(siteList,siteSheet+'\nsite99,Pump,ea,9'));
  assert.equal((await uploadList(siteList,siteSheet)).count,1);
  assert.equal((await uploadList(siteList,siteSheet)).count,0);
  assert.equal((await uploadList(siteList,'sku,current_stock,original_stock\nSITE99,7,9')).count,1);
  await assert.rejects(postList(siteList,'sku,current_stock,original_stock\nSITE99,1,9'));
  assert.equal((await request('inventory?project_id='+id,admin)).find(x=>x.sku==='SITE99').current_stock,7);
  assert.ok(!(await request('warehouse',admin)).items.some(x=>x.sku==='SITE99'));
  assert.equal((await postList(people,'Employee Code,Full Name,Job Title\nE33,Sample,Engineer')).preview[0].action,'Add');
  console.log('PASS site inventory isolation, aliases, duplicate and stale count protection');
  const staffCsv='employee_id,name,trade,site\nEMP1,"Demo, Mobile",HVAC,Site';
  assert.equal((await uploadList(people,staffCsv)).count,1);
  assert.equal((await uploadList(people,staffCsv)).count,0);
  assert.equal((await uploadList(people,'employee_id,trade\nEMP1,Electrical')).count,1);
  await assert.rejects(postList(people,staffCsv+'\nEMP1,Duplicate,HVAC,Site'));
  await assert.rejects(postList(people,staffCsv,'',client));
  const person=(await request('workers?project_id='+id,admin)).find(w=>w.employee_id==='EMP1');
  assert.equal(person.trade,'Electrical');
  await request(project+'/mobile-login/'+person.id,admin,{username:'delivery_worker',password});
  const mobile=await login('delivery_worker');
  await request('me/password',mobile,{current_password:password,new_password:'Next!'+crypto.randomUUID()},'PUT');
  const template='sku,material,unit,current_stock,unit_cost,currency\nW1,Cable,m,20,5,EUR\nW2,Valve,ea,10,7,EUR';
  assert.equal((await uploadList(stock,template)).count,2);
  await assert.rejects(postList(stock,'sku,current_stock\nW1,-1'));
  const route=project+'/store-orders';
  const catalog=await request(route,mobile);
  assert.equal(catalog.items.length,2);
  assert.ok(catalog.job);
  assert.equal(catalog.people.length,1);
  const lines=catalog.items.map(item=>({id:item.id,quantity:6}));
  const order={destination:'Level 2',job_ref:'J101',lines};
  const order1=await request(route,mobile,order);
  const order2=await request(route,mobile,order);
  const action=route+'/'+order1.id+'/';
  await assert.rejects(request(action+'accept',mobile,{version:1}));
  await request(action+'accept',admin,{version:1});
  await assert.rejects(request(route+'/'+order2.id+'/accept',admin,{version:1}));
  await assert.rejects(postList(stock,'sku,current_stock\nW1,2'));
  assert.equal((await request('warehouse',admin)).items[0].reserved,6);
  const receipt={version:2,quantities:lines.map(l=>({...l,quantity:4,checked:true})),signature:[[[1,1],[43,120],[100,30]]]};
  await assert.rejects(request(action+'receive',admin,receipt));
  await assert.rejects(request(action+'receive',mobile,{...receipt,signature:[]}));
  await assert.rejects(request(action+'receive',mobile,{...receipt,quantities:[receipt.quantities[0],{...receipt.quantities[1],checked:false}]}));
  assert.equal((await request('warehouse',admin)).items[0].current_stock,20);
  assert.equal((await request(action+'receive',mobile,receipt)).state,'Partial');
  await assert.rejects(request(action+'receive',mobile,receipt));
  assert.equal((await request(action+'receive',mobile,{...receipt,version:3,quantities:receipt.quantities.map(q=>({...q,quantity:2}))})).state,'Delivered');
  const book=await request('warehouse',admin);
  assert.equal(book.items[0].current_stock,14);
  assert.equal(book.items[0].reserved,0);
  assert.equal(book.journal.filter(j=>j.job_ref==='J101').reduce((s,j)=>s-j.quantity*j.unit_cost,0),72);
  assert.equal((await request(route,mobile)).orders.find(o=>o.id===order1.id).receipts.length,2);
  await request(route+'/'+order2.id+'/reject',admin,{version:1,note:'Duplicate'});
  await assert.rejects(request('warehouse',mobile));
  await assert.rejects(request('projects/'+created.id+'/store-orders',mobile));
  const incoming={id:book.items[0].id,quantity:8,reference:'GRN-01'};
  await request('warehouse/receive',admin,incoming);
  await assert.rejects(request('warehouse/receive',admin,incoming));
  const pending=await postList(stock,'sku,current_stock\nW1,1');
  await request('warehouse/receive',admin,{...incoming,reference:'GRN-02'});
  await assert.rejects(postList(stock,'sku,current_stock\nW1,1',pending.token));
  assert.equal((await request('warehouse',admin)).items[0].current_stock,30);
  assert.equal((await request('warehouse',manager)).items.length,0);
  console.log('PASS warehouse imports, job postings, reservations, signed partial receipts and access');

  await uploadList(stock,'sku,min_stock_level\nW1,35');
  const costPath=project+'/material-costs';
  const issues=await request(costPath,admin);
  assert.equal(issues.length,4);
  await assert.rejects(request(costPath,mobile));
  const line=await request('boq',admin,{project_id:id,item_number:'B10',description:'Electrical',tender_amount:100});
  const mapping={id:issues[0].id,previous:'',boq:line.id};
  await assert.rejects(request(costPath,admin,{...mapping,boq:'unknown'}));
  await request(costPath,admin,mapping);
  await assert.rejects(request(costPath,admin,mapping));
  assert.ok((await request(costPath,admin)).some(i=>i.item_number==='B10'));
  const restock='warehouse/restocks', ids=[incoming.id];
  await assert.rejects(request(restock,mobile,{ids}));
  assert.equal((await request(restock,manager,{ids})).count,0);
  assert.equal((await request(restock,admin,{ids:[...ids,...ids]})).count,1);
  assert.equal((await request(restock,admin,{ids})).count,0);
  const readBack=async()=> (await request('warehouse',admin)).restocks[0];
  const draft=await readBack(), url=restock+'/'+draft.id+'/';
  assert.equal(draft.quantity,5);
  await request(url+'quote',admin,{supplier:'Alpha',price:7,version:1});
  await assert.rejects(request(url+'quote',admin,{supplier:'Beta',price:6,version:1}));
  await request(url+'quote',admin,{supplier:'Beta',price:6,version:2});
  const bid=(await readBack()).quotes[1].id;
  await assert.rejects(request(url+'approve',manager,{version:3,quote:bid}));
  await request(url+'approve',admin,{version:3,quote:bid});
  const delivery={quantity:2,reference:'GRN-03',version:4};
  await request(url+'receive',admin,delivery);
  await assert.rejects(request(url+'receive',admin,{...delivery,version:5}));
  await assert.rejects(request(url+'receive',admin,{quantity:4,reference:'GRN-04',version:5}));
  await request(url+'receive',admin,{quantity:3,reference:'GRN-04',version:5});
  assert.equal((await readBack()).state,'Received');
  const move={id:incoming.id,previous:'',destination:'Rack B'};
  await request('warehouse/move',admin,move);
  await assert.rejects(request('warehouse/move',admin,move));
  const finalBook=await request('warehouse',admin);
  assert.equal(finalBook.items[0].current_stock,35);
  assert.equal(finalBook.items[0].storage_location,'Rack B');
  assert.equal(finalBook.items[0].unit_cost,5.142857);
  assert.equal(finalBook.moves[0].destination,'Rack B');
  console.log('PASS restock, supplier comparison, approvals, partial receipts, average cost and bin transfers');

  const replacement=await request(drawing+'/new-version',admin,{new_revision:'Rev Z',change_summary:'Update'});
  assert.equal((await fetch(oldUrl)).status,404);
  assert.equal(replacement.document.visibility,'Internal');
  assert.equal(replacement.document.status,'Submitted');
  await assert.rejects(request(drawing+'/new-version',admin,{new_revision:'Rev Z'}));
  await assert.rejects(request(drawing,admin,{expected_revision:'Rev X',status:'Approved'},'PUT'));
  await assert.rejects(request(drawing,admin,{visibility:'Client'},'PUT'));
  await request(drawing,admin,{expected_revision:'Rev Z',status:'Approved'},'PUT');
  assert.equal((await request(drawing+'/revisions',admin)).document.status,'Approved');
  console.log('PASS revision review and stale decision protection');
  const createJob=title=>request('tasks',admin,{title,project_id:id,trade:'Plumbing',start:'2026-03-10',end:'2026-03-16',status:'Not Started',progress:0});
  const first=await createJob('Pipe A'),second=await createJob('Pipe B');
  const crewRoute=project+'/crew-load?date=2026-03-11';
  await assert.rejects(request(crewRoute,mobile));
  assert.ok((await request(crewRoute,admin)).people.some(p=>p.id===person.id));
  await assert.rejects(request(crewRoute,admin,{worker:person.id,ids:[first.id,'bad']}));
  await request(crewRoute,admin,{worker:person.id,ids:[first.id,second.id]});
  assert.equal((await request(crewRoute,admin)).people.find(p=>p.id===person.id).jobs,2);
  await assert.rejects(request(crewRoute,admin,{worker:person.id,ids:[second.id]}));
  await request('dependencies',admin,{project_id:id,predecessor_id:first.id,successor_id:second.id,dependency_type:'Finish-to-Start'});
  await request(project+'/recalculate-schedule',admin,{});
  const before=await request('tasks/'+first.id,admin),after=await request('tasks/'+second.id,admin);
  assert.ok(after.start>before.end);
  assert.equal((await request(project+'/recalculate-schedule',admin,{})).updated_count,0);
  console.log('PASS schedule links, atomic crew assignments and repeat calculation');

  const excelRows='sku,material,unit,current_stock,min_stock_level,unit_cost,currency,original_stock\nW1,Cable,m,35,35,5.142857,EUR,35';
  assert.equal((await uploadList(stock,excelRows)).count,0);
  await assert.rejects(postList(stock,excelRows.replace('EUR,35','EUR,34')));
  const spec=await request('documents',admin,{project_id:id,name:'Pipe details',category:'Material data sheet',tender_package:'T-8',
    material_type:'Pipe',manufacturer:'Sample',model_ref:'PX3',approval_ref:'A-1',status:'Approved',attachment_data:data,attachment_name:'Pipe.pdf'});
  const stored=await request('documents/'+spec.id,admin);
  assert.equal(stored.model_ref,'PX3');
  assert.equal(stored.approval_ref,'A-1');
  assert.equal(stored.tender_package,'T-8');
  assert.equal(stored.visibility,'Internal');
  const links=project+'/drawing-links',share={id:spec.id,action:'share',revision:String(stored.revision||'')};
  await assert.rejects(request(links,admin,share));
  await assert.rejects(request(links,client,share));
  assert.equal((await fetch(base+'shared-drawing/unknown')).status,404);
  await assert.rejects(request('punchlist/batch',admin,{project_id:id,items:[{item:'Reject invalid',attachment_data:'bad'}]}));
  console.log('PASS tender register, stock precision and stale snapshot');
} finally {
  if (server.exitCode === null) {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await stopped;
  }
  rmSync(temp, { recursive: true, force: true });
}
