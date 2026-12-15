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

const {chromium}=await import('./qa/node_modules/playwright-core/index.mjs');
const browser=await chromium.launch({channel:'chrome'});
const faults=[];
try{
  await request('users',admin,{username:'teststores',name:'Warehouse Tester',role:'Admin',password,project_ids:[id]});
  const token=await login('teststores');
  await request('me/password',token,{current_password:password,new_password:'Next!'+crypto.randomUUID()},'PUT');
  const start=async(tok,width)=>{
    const page=await browser.newPage({viewport:{width,height:900}});
    page.setDefaultTimeout(7500);
    page.on('pageerror',err=>{console.log('ERROR',err.message);faults.push(err.message)});
    page.on('response',r=>{if(r.status()>=400 && r.url().startsWith(base))console.log('HTTP',r.status(),new URL(r.url()).pathname)});
    await page.addInitScript(tok=>localStorage.setItem('mep_token',tok),tok);
    await page.goto(base.slice(0,-4));
    return page;
  };
  const page=await start(token,1440);
  await page.locator('#sidebar-project-select').selectOption(id);
  const main=page.locator('main').last();
  const open=async label=>{
    await page.locator('[title="Jump to module (Ctrl+K)"]').click();
    await page.locator('[aria-label="Module Command Palette"]').getByText(label,{exact:true}).first().click();
    await page.locator('[aria-label=Breadcrumb]').getByText(label,{exact:true}).waitFor();await delay(400);
    console.log('CHECK',label,(await main.innerText()).replaceAll('\n',' ').slice(0,170));
  };
  const uploadUI=async (name,csv)=>{
    await main.getByText(/Bulk upload/).first().click();
    await main.locator('input[accept=".xlsx,.csv,.tsv"]').setInputFiles({name,mimeType:'text/csv',buffer:Buffer.from(csv)});
    await main.getByText('Apply changes').click();
    await main.getByText('1 records saved').waitFor();
  };
  await open('Employees');await uploadUI('staff.csv','employee_id,name,trade\nEMP2,Extra Employee,Pipework');
  await open('Warehouse');await uploadUI('stock.csv','sku,material,unit,current_stock,unit_cost\nW3,Elbow,ea,12,2');
  await main.getByRole('button',{name:/Job orders/}).click();
  await main.getByText('New order',{exact:true}).click();
  await main.getByPlaceholder('Site / floor / zone').fill('Level 9');
  await main.getByLabel('Receiving employee').selectOption({index:1});
  await main.getByLabel('Request W3').fill('4');
  await main.getByText(/Send to warehouse/).click();
  await main.locator('summary').filter({hasText:'Level 9'}).click();
  await main.getByText('Accept & reserve').click();
  await main.locator('summary').filter({hasText:/Accepted.*Level 9/}).waitFor();
  console.log('CHECK warehouse accepted');
  const phone=await start(mobile,390);
  await phone.locator('summary').filter({hasText:/Accepted.*Level 9/}).click();
  await phone.getByLabel('Delivered W3').fill('5');
  await phone.getByText(/Enter 0–4/).waitFor();
  assert.ok(await phone.getByLabel('Confirm W3').isDisabled());
  assert.equal(await phone.locator('svg.signature').count(),0);
  await phone.getByLabel('Delivered W3').fill('3');
  await phone.getByText('1 ea left after signing').waitFor();
  console.log('CHECK excess quantities blocked, remaining balance shown');
  await phone.getByLabel('Confirm W3').check();
  const pad=phone.locator('details[open] > svg.signature').first();await pad.scrollIntoViewIfNeeded();
  const b=await pad.boundingBox();await phone.mouse.move(b.x+12,b.y+30);await phone.mouse.down();
  await phone.mouse.move(b.x+65,b.y+56,{steps:10});await phone.mouse.move(b.x+115,b.y+18,{steps:10});await phone.mouse.up();
  await phone.getByText('Sign & confirm delivery').click();
  await phone.locator('summary').filter({hasText:/Partial.*Level 9/}).waitFor();
  console.log('CHECK mobile signed',await phone.evaluate(()=>document.documentElement.scrollWidth));
  await main.getByRole('button',{name:'Refresh',exact:true}).first().click();
  await main.getByRole('button',{name:/Postings/}).click();
  await main.getByRole('row').filter({hasText:'W3 · Elbow'}).filter({hasText:'EUR -6.00'}).waitFor();
  await main.getByText('Issued · EUR 78.00').waitFor();
  const issued=(await request('warehouse',admin)).journal.find(row=>row.sku==='W3' && row.project_id===id);
  assert.equal(issued.quantity,-3);assert.equal(issued.unit_cost,2);assert.ok(issued.receipt_id);
  const download=page.waitForEvent('download');await main.getByText('Export postings').click();assert.equal((await download).suggestedFilename(),'warehouse-postings.csv');
  await main.getByRole('row').filter({hasText:'EUR -6.00'}).getByRole('button',{name:/View receipt/}).click();
  const ticket=main.locator('.store-ticket[open]');
  await ticket.locator('details[open] svg.signature').waitFor();
  assert.equal(await ticket.locator('details[open]').getAttribute('data-receipt'),issued.receipt_id);
  await ticket.getByText('1 ea outstanding').waitFor();
  await main.getByText('All job orders').click();
  await main.getByLabel('Find order').fill('Level 9');
  assert.equal(await main.locator('.store-ticket').count(),1);
  await main.getByLabel('Find order').clear();
  await main.getByRole('button',{name:/History/}).click();
  await main.locator('summary').filter({hasText:/Delivered/}).waitFor();
  assert.equal(await main.locator('.store-ticket').count(),2);
  await main.getByLabel('Job',{exact:true}).selectOption('');
  await main.getByLabel('Find across jobs').fill('Level 9');
  await main.locator('.store-queue').click();
  await main.locator('.store-ticket[open]').getByText('1 ea outstanding').waitFor();
  console.log('CHECK posting, history and cross-job links');
  await phone.getByRole('button',{name:'New order',exact:true}).click();
  assert.ok(await phone.getByLabel('Receiving employee').inputValue());
  assert.ok(await phone.getByLabel('Job reference').inputValue());
  assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  console.log('CHECK mobile default job and recipient');
  await open('Inventory');await main.getByText('New order',{exact:true}).waitFor();
  await open('Drawings & Documents');await main.getByText('Upload specifications').click();
  const modal=main.locator('form').filter({hasText:'Select files'}).first();
  await modal.locator('input[type=file]').setInputFiles(['Valve','Duct'].map(n=>({name:n+'.txt',mimeType:'text/plain',buffer:Buffer.from('test '+n)})));
  await modal.getByText('Upload 2 files').click();
  await modal.waitFor({state:'hidden'});
  const docs=await request('documents?project_id='+id,admin);
  console.log('CHECK file metadata',docs.map(d=>[d.category,d.status,d.visibility]));
  assert.equal(docs.filter(d=>d.category==='Specification'&&d.status==='Draft'&&d.visibility==='Internal').length,2);
  for(const d of docs.filter(d=>d.category==='Specification')){
    assert.equal(Buffer.from(d.attachment_data.split(',')[1],'base64').toString(),'test '+d.name);
  }
  assert.equal((await request('documents?project_id='+id,client)).filter(d=>d.category==='Specification').length,0);
  console.log('CHECK draft specifications');
  await open('BOQ & Costs');
  const boqs=main.locator('input[type=file][multiple]').first();
  await boqs.waitFor({state:'attached'});
  page.once('dialog',d=>d.accept());
  await boqs.setInputFiles(['M','P'].map(n=>({name:n+'-job.csv',mimeType:'text/csv',buffer:Buffer.from('Item No,Description,Unit,Quantity,Rate,Amount\n'+n+'001,Install '+n+' conduit,m,10,5,50')})));
  await main.getByText(/M-job.csv.*P-job.csv/).first().waitFor({timeout:20000});
  console.log('CHECK BOQ batch',(await main.innerText()).replaceAll('\n',' ').slice(0,470));
  assert.doesNotMatch(await main.innerText(),/Import error/);
  const added=await request('boq?project_id='+id,admin);
  assert.ok(['M001','P001'].every(n=>added.some(row=>row.item_number===n && Number(row.tender_amount)===50)));
  console.log('CHECK two BOQ lines saved');
  assert.deepEqual(faults,[]);
}finally{await browser.close();}
} finally {
  if (server.exitCode === null) {
    const stopped = new Promise(resolve => server.once('exit', resolve));
    server.kill();
    await stopped;
  }
  rmSync(temp, { recursive: true, force: true });
}

