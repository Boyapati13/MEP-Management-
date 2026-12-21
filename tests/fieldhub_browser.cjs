const {chromium}=require('playwright-core')
const fs=require('node:fs'),path=require('node:path')
const host=process.env.FIELDHUB_TEST_URL||'http://127.0.0.1:8069'
const assert=require('node:assert/strict')
assert.match(host,/^http:\/\/127\.0\.0\.1:\d+$/)
async function run(){
 const browser=await chromium.launch({channel:'msedge',headless:true,
   env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('ORBIT_')&&!k.includes('PASSWORD')))})
 try {
 const phone=process.argv.includes('phone')
 const session=await browser.newContext(phone?{...require('playwright-core').devices['Pixel 7']}:{viewport:{width:1366,height:840}})
 const tab=await session.newPage()
 tab.setDefaultTimeout(90000)
 tab.on('pageerror',e=>console.log(e.message.slice(0,120)))
 await tab.route('**/*',async r=>{
   const url=new URL(r.request().url())
   if(url.origin===host)return r.continue()
   if(url.origin==='http://127.0.0.1:5179' && /^\/(assets\/[\w.-]+|index.html)$/.test(url.pathname)){
      const file=path.resolve('../FieldHub-original-162'+url.pathname)
      if(fs.existsSync(file))return r.fulfill({path:file})
   }
   await r.abort()
 })
 async function view(url,name){
   await tab.goto(url,{waitUntil:'domcontentloaded',timeout:120000})
   await tab.waitForLoadState('networkidle',{timeout:45000}).catch(()=>{})
   console.log(name,tab.url().split('?')[0],(await tab.locator('body').innerText()).slice(0,170))
   await tab.screenshot({path:'../'+name+'.png',timeout:60000})
 }
 if(process.argv.includes('baseline'))await view('http://127.0.0.1:5179/index.html','original-login')
 const res=await tab.request.post(host+'/web/session/authenticate',{data:{jsonrpc:'2.0',method:'call',id:1,params:{db:process.env.ORBIT_DATABASE,login:process.env.ORBIT_ADMIN_LOGIN,password:process.env.ORBIT_ADMIN_PASSWORD}}})
 assert.ok((await res.json()).result?.uid)
 if(process.argv.includes('baseline')){
   await view(host+'/fieldhub','previous')
   await view(host+await tab.locator('a[href^="/odoo/action-"]').first().getAttribute('href'),'standard')
   return
 }
 if(process.argv.includes('local-assets'))await tab.route('**/mep_core/static/workspace/app.*',r=>r.fulfill({path:path.resolve('custom_addons/mep_core/static/workspace',path.basename(new URL(r.request().url()).pathname))}))
 await view(host+'/','restored')
 if(phone)await tab.getByLabel('Toggle navigation').click()
 await tab.locator('#fh-app aside').waitFor()
 if(process.argv.includes('tools')){
   const ws=await (await tab.request.get(host+'/fieldhub/api/workspace')).json()
   assert.ok(ws.projects.length)
   await tab.getByLabel('Project',{exact:true}).selectOption(String(ws.projects[0].id))
   for(const [label,url] of [['Activity History','project-history'],['Clock In / Out','clock'],['Setup',''],['Accounting and payroll','']]){
     const response=url&&tab.waitForResponse(r=>r.url().includes('/fieldhub/api/'+url),{timeout:15000})
     await tab.locator('aside').getByRole('button',{name:label,exact:true}).click({timeout:15000})
     if(response)assert.equal((await response).status(),200,label)
     await tab.getByLabel('Close tool').click()
     console.log(label,'loaded')
   }
   console.log('Registered',Object.keys(ws.registers).length)
   return
 }
 if(process.argv.includes('registers')){
   assert.equal(host,'http://127.0.0.1:8078')
   assert.equal(process.env.ORBIT_DATABASE,'fh_ui_162')
   tab.setDefaultTimeout(20000)
   const ws=await (await tab.request.get(host+'/fieldhub/api/workspace')).json()
   const projects=ws.projects.filter(p=>p.name.startsWith('QA '))
   assert.ok(projects.length>=2)
   const keys=['work-packages','selections','inspections','field-notes','actions','decisions','submittals','risks','ncrs','handover','commissioning','site-instructions']
   for(const key of keys){
     const title='QA '+key+' '+Date.now()
     await tab.locator('aside [data-view="'+key+'"]').click()
     await tab.getByRole('button',{name:/^New /}).first().click()
     await tab.locator('form input[name=name]').fill(title)
     await tab.locator('form select[name=project]').selectOption(String(projects[0].id))
     if(key==='inspections')await tab.locator('[name=outcome]').selectOption('pass')
     if(key==='selections')await tab.locator('[name=allowance]').fill('125.50')
     const created=tab.waitForResponse(r=>r.url().endsWith('/create/'+key))
     await tab.getByRole('button',{name:'Save',exact:true}).click()
     const response=await created
     assert.equal(response.status(),200,key)
     const {id}=await response.json()
     const row=tab.locator('tbody').getByRole('button',{name:title})
     await row.waitFor()
     const other=await tab.request.get(host+'/fieldhub/api/register/'+key+'?project='+projects[1].id)
     assert.ok(!(await other.json()).rows.some(r=>r.id===id))
     if(key==='work-packages'){
       const wrong=await tab.request.post(host+'/fieldhub/api/stage/actions/'+id,{form:{stage:'done',csrf_token:ws.csrf}})
       assert.equal(wrong.status(),403)
     }
     if(key!=='site-instructions'){
       await row.click()
       const changed=tab.waitForResponse(r=>r.url().includes('/stage/'+key+'/'))
       await tab.getByRole('button',{name:'Send for review'}).click()
       assert.equal((await changed).status(),200)
       await tab.locator('tr').filter({hasText:title}).getByText('review',{exact:true}).waitFor()
     }
     console.log(key,'saved, scoped and read back')
   }
   return
 }
 if(process.argv.includes('sync')){
   assert.equal(host,'http://127.0.0.1:8078')
   assert.equal(process.env.ORBIT_DATABASE,'fh_ui_162')
   tab.setDefaultTimeout(30000)
   const ws=await (await tab.request.get(host+'/fieldhub/api/workspace')).json()
   const key=Date.now().toString()
   const project=ws.projects.find(p=>p.name.startsWith('QA '))
   assert.ok(project)
   if(phone)assert.ok(await tab.evaluate(()=>navigator.userAgent.includes('Android')))
   await tab.locator('aside [data-view=punchlist]').click()
   await tab.locator('main[aria-busy=false]').waitFor()
   await tab.evaluate(()=>navigator.serviceWorker.ready)
   await tab.context().setOffline(true)
   await tab.getByRole('button',{name:'New snag',exact:true}).click()
   await tab.locator('form input[name=name]').fill('QA offline '+key)
   await tab.locator('form select[name=project]').selectOption(String(project.id))
   await tab.locator('input[name=photo]').setInputFiles({name:'site.jpg',mimeType:'image/jpeg',buffer:await tab.screenshot({type:'jpeg'})})
   await tab.getByRole('button',{name:'Save on device'}).click()
   await tab.getByText(/Waiting to sync/).waitFor()
   const queued=await tab.evaluate(()=>new Promise((resolve,reject)=>{
     const db=indexedDB.open('fieldhub-site-drafts')
     db.onsuccess=()=>{const req=db.result.transaction('pending').objectStore('pending').getAll()
       req.onsuccess=()=>resolve(req.result[0].id);req.onerror=reject}
   }))
   const context=tab.context()
   await tab.close()
   const reopened=await context.newPage()
   await reopened.goto(host+'/fieldhub')
   await reopened.getByText('FieldHub is offline').waitFor({timeout:15000})
   await context.setOffline(false)
   await reopened.locator('#fh-app aside').waitFor({timeout:30000,state:'attached'})
   const until=Date.now()+30000
   while(Date.now()<until){
     const saved=await (await reopened.request.get(host+'/fieldhub/api/register/punchlist?q='+key)).json()
     if(saved.total===1&&saved.rows[0].has_photo)break
     await reopened.waitForTimeout(500)
   }
   const beforeReplay=await (await reopened.request.get(host+'/fieldhub/api/register/punchlist?q='+key)).json()
   assert.equal(beforeReplay.total,1)
   assert.equal(beforeReplay.rows[0].has_photo,true)
   assert.equal(await reopened.evaluate(()=>new Promise(resolve=>{
     const db=indexedDB.open('fieldhub-site-drafts')
     db.onsuccess=()=>{const req=db.result.transaction('pending').objectStore('pending').count()
       req.onsuccess=()=>resolve(req.result===0)}
   })),true)
   const replay=await reopened.request.post(host+'/fieldhub/api/create/punchlist',{form:{csrf_token:ws.csrf,submission:queued,offline_owner:ws.syncOwner,name:'QA offline '+key,project:String(project.id)}})
   assert.ok((await replay.json()).replayed)
   const mismatch=await reopened.request.post(host+'/fieldhub/api/create/punchlist',{form:{csrf_token:ws.csrf,submission:queued,offline_owner:ws.syncOwner+'-other',name:'QA offline '+key,project:String(project.id)}})
   assert.equal(mismatch.status(),403)
   const found=await (await reopened.request.get(host+'/fieldhub/api/register/punchlist?q='+key)).json()
   assert.equal(found.total,1);assert.equal(found.rows[0].has_photo,true)
   console.log('Offline photo, reconnect and replay passed')
   const scan=await reopened.request.post(host+'/fieldhub/api/contract',{multipart:{csrf_token:ws.csrf,contract:{name:'scan.pdf',mimeType:'application/pdf',buffer:fs.readFileSync('../FieldHub-QA-tools/ocr-test.pdf')}}})
   const parsed=await scan.json()
   assert.equal(parsed.name,'Harbour Works');assert.equal(parsed.budget,'45000')
   assert.equal(parsed.start_date,'2031-02-13')
   console.log('Scanned contract passed')
   if(phone)await reopened.getByLabel('Toggle navigation').click()
   await reopened.locator('aside [data-view=projects]').click()
   await reopened.getByRole('button',{name:'New project',exact:true}).click()
   await reopened.locator('input[name=contract]').setInputFiles({name:'schedule.txt',mimeType:'text/plain',buffer:Buffer.from('Project: QA linked '+key+'\nTask ID | Task | Start | Finish | Predecessors\nA | First | 2032-04-04 | 2032-04-05 |\nB | Second | 2032-04-06 | 2032-04-08 | A')})
   await reopened.getByText('Schedule · 2').waitFor()
   const pending=reopened.waitForResponse(r=>r.url().endsWith('/create/projects'))
   await reopened.getByRole('button',{name:'Save',exact:true}).click()
   const response=await pending
   assert.equal(response.status(),200)
   const {id}=await response.json()
   const list=async()=>(await (await reopened.request.get(host+'/fieldhub/api/register/tasks?project='+id)).json()).rows
   const tasks=await list()
   const a=tasks.find(t=>t.name==='First'),b=tasks.find(t=>t.name==='Second')
   assert.deepEqual(b.depend_on_ids,[a.id]);assert.equal(b.can_complete,false)
   const finish=async t=>(await reopened.request.post(host+'/fieldhub/api/task/'+t.id+'/complete',{form:{csrf_token:ws.csrf}})).status()
   assert.equal(await finish(b),409)
   assert.equal(await finish(a),200)
   assert.equal(await finish(b),200)
   console.log('Dependency blocked and released correctly')
   return
 }
 if(process.argv.includes('long-contract')){
   assert.equal(host,'http://127.0.0.1:8078')
   assert.equal(process.env.ORBIT_DATABASE,'fh_ui_162')
   await tab.locator('aside [data-view=projects]').click()
   await tab.getByRole('button',{name:'New project',exact:true}).click()
   const name='QA long '+Date.now()
   const rows=Array.from({length:137},(_,i)=>'QA activity '+(i+1)+' | 2032-04-04 | 2032-04-06')
   await tab.locator('input[name=contract]').setInputFiles({name:'QA.txt',mimeType:'text/plain',buffer:Buffer.from(['Project: '+name,'Task | Start | Finish',...rows].join('\n'))})
   await tab.getByText('Schedule · 137').waitFor()
   const pending=tab.waitForResponse(r=>r.url().endsWith('/create/projects'))
   await tab.getByRole('button',{name:'Save',exact:true}).click()
   assert.equal((await pending).status(),200)
   await tab.locator('aside [data-view=tasks]').click()
   await tab.getByRole('button',{name:'Gantt',exact:true}).click()
   await tab.locator('.gantt button').nth(136).waitFor()
   assert.equal(await tab.locator('.gantt button').count(),137)
   console.log('137 dated activities imported and displayed on one Gantt')
   return
 }
 if(process.argv.includes('evidence')){
   assert.equal(host,'http://127.0.0.1:8078')
   assert.equal(process.env.ORBIT_DATABASE,'fh_ui_162')
   tab.setDefaultTimeout(15000)
   const name='QA contract '+Date.now()
   const file=Buffer.from('Project name: '+name+'\nProject code: QA-1\nClient: QA only\nStart date: 2030-01-02\nEnd date: 2030-06-02\nContract value: EUR 1,234.50\nLocation: Test site\nScope: Wiring')
   async function save(key){
     const saved=tab.waitForResponse(r=>r.url().endsWith('/create/'+key))
     await tab.getByRole('button',{name:'Save',exact:true}).click()
     const res=await saved
     assert.equal(res.status(),200)
     return (await res.json()).id
   }
   await tab.locator('aside [data-view=projects]').click()
   await tab.getByRole('button',{name:'New project',exact:true}).click()
   const source=Buffer.concat([file,Buffer.from('\nItem | Description | Unit | Qty | Rate | Amount\nA1 | Cable | m | 8 | 2.50 | 20\nTask | Start | Finish\nPull cable | 2030-01-03 | 2030-01-08')])
   const upload={name:'QA.txt',mimeType:'text/plain',buffer:source}
   const extra={name:'extra.csv',mimeType:'text/csv',buffer:Buffer.from('Item,Description,Unit,Qty,Rate,Amount\nB2,'+name+',m,10,3.00,30')}
   await tab.getByRole('heading',{name:'Upload documents'}).waitFor()
   await tab.getByLabel('Upload documents',{exact:true}).setInputFiles([upload,extra])
   await tab.locator('.project-upload li').filter({hasText:'extra.csv'}).waitFor()
   assert.equal(await tab.locator('.project-upload li').count(),2)
   await tab.getByText(/Review the suggested/).waitFor()
   for(const [k,v] of Object.entries({name,code:'QA-1',start_date:'2030-01-02',budget:'1234.50',scope:'Wiring'}))
     assert.equal(await tab.locator('[name='+k+']').inputValue(),v)
   assert.equal(await tab.getByLabel('boq 1 qty').inputValue(),'8')
   assert.equal(await tab.getByLabel('tasks 1 end').inputValue(),'2030-01-08')
   const ws=await (await tab.request.get(host+'/fieldhub/api/workspace')).json()
   const retry=async tables=>tab.request.post(host+'/fieldhub/api/create/projects',{multipart:{
     name,csrf_token:ws.csrf,contract:upload,submission:require('node:crypto').randomUUID(),tables:JSON.stringify(tables),table_currency:ws.currency}})
   const parsed=JSON.parse(await tab.locator('input[name=tables]').inputValue())
   const invalid=await retry({...parsed,tasks:[{name:'Invalid',start:'2030-01-06',end:'2030-01-02'}]})
   assert.equal(invalid.status(),400)
   await tab.locator('input[name=table_currency]').fill(ws.currency)
   const pid=await save('projects')
   assert.equal((await retry(parsed)).status(),409)
   const query=async key=>(await (await tab.request.get(host+'/fieldhub/api/register/'+key+'?project='+pid)).json()).rows
   const boq=await query('boq'), tasks=await query('tasks')
   assert.equal(boq.length,2);assert.equal(boq.find(r=>r.item_number==='A1').tender_amount,20)
   assert.equal(boq.find(r=>r.item_number==='B2').tender_amount,30)
   assert.equal(tasks.length,1);assert.equal(tasks[0].date_deadline,'2030-01-08')
   assert.equal(tasks[0].fieldhub_planned_start,'2030-01-03')
   console.log('BOQ, schedule, rollback and repeat-file protection passed')
   const attachments=await tab.request.post(host+'/web/dataset/call_kw/ir.attachment/search_read',{data:{
     jsonrpc:'2.0',method:'call',id:1,params:{model:'ir.attachment',method:'search_read',args:[[['res_model','=','project.project'],['res_id','=',pid],['name','=','QA.txt']],['datas']],kwargs:{}}}})
   assert.deepEqual(Buffer.from((await attachments.json()).result[0].datas,'base64'),source)
   console.log('Autofill and contract bytes passed')
   await tab.locator('aside [data-view=punchlist]').click()
   await tab.getByRole('button',{name:'New snag',exact:true}).click()
   await tab.locator('form input[name=name]').fill(name)
   await tab.locator('form select[name=project]').selectOption(String(pid))
   const image=await tab.screenshot({type:'jpeg'})
   await tab.locator('input[capture=environment]').setInputFiles({name:'QA.jpg',mimeType:'image/jpeg',buffer:image})
   await tab.getByAltText('Snag preview').waitFor()
   await save('punchlist')
   await tab.locator('tbody').getByRole('button',{name}).click()
   await tab.getByAltText('Snag photo').waitFor()
   for(const link of ['Download snag report PDF','Project snag report PDF']){
     const download=tab.waitForEvent('download')
     await tab.getByText(link,{exact:true}).click()
     const pdf=fs.readFileSync(await (await download).path()).toString('latin1')
     assert.ok(pdf.startsWith('%PDF-')&&pdf.includes('/Subtype /Image'))
     console.log(link,'with embedded image passed')
     if(link.startsWith('Download'))await tab.getByLabel('Close',{exact:true}).click()
   }
   return
 }
 if(process.argv.includes('compare')){
   const workspace=await (await tab.request.get(host+'/fieldhub/api/workspace')).json()
   let count=0, populated=0, empty=0
   for(const [key,reg] of Object.entries(workspace.registers)){
     const response=await tab.request.get(host+'/fieldhub/api/register/'+key)
     assert.ok(response.ok(),key)
     const {rows}=await response.json()
     if(!rows.length){empty++;continue}
     const fields=reg.columns.filter(f=>f!=='date_deadline')
     const model=reg.model
     const result=await tab.request.post(host+'/web/dataset/call_kw/'+model+'/read',{data:{
       jsonrpc:'2.0',method:'call',id:1,params:{model,method:'read',args:[rows.map(r=>r.id),fields],kwargs:{}}}})
     const data=await result.json()
     assert.ok(data.result,key)
     const native=new Map(data.result.map(r=>[r.id,r]))
     for(const row of rows){
       assert.ok(native.has(row.id),key)
       for(const field of fields)assert.ok(require('node:util').isDeepStrictEqual(row[field],native.get(row.id)[field]),key+' '+field)
     }
     console.log(key,rows.length)
     count+=rows.length;populated++
   }
   console.log({count,populated,empty})
   return
 }
 if(process.argv.includes('roundtrip')){
   assert.equal(host,'http://127.0.0.1:8078')
   assert.equal(process.env.ORBIT_DATABASE,'fh_ui_162')
   const name='QA linked '+Date.now()
   await tab.locator('aside [data-view=projects]').click()
   await tab.getByRole('button',{name:'New project',exact:true}).click()
   await tab.locator('form input[name=name]').fill(name)
   await tab.locator('select[name=customer] option').nth(2).waitFor({state:'attached'})
   const ids=await tab.locator('select[name=customer] option').evaluateAll(opts=>opts.slice(1,3).map(o=>Number(o.value)))
   await tab.locator('select[name=customer]').selectOption(String(ids[0]))
   const created=tab.waitForResponse(r=>r.url().endsWith('/create/projects'))
   await tab.getByRole('button',{name:'Save',exact:true}).click()
   const {id}=await (await created).json()
   assert.ok(id)
   await tab.locator('tbody').getByText(name).click()
   const pending=tab.context().waitForEvent('page')
   await tab.getByText('Open this record in Odoo').click()
   const native=await pending
   await native.locator('.o_form_view').first().waitFor({timeout:45000})
   assert.ok(native.url().endsWith('/'+id))
   async function rpc(method,args){
     const response=await native.request.post(host+'/web/dataset/call_kw/project.project/'+method,{data:{
       jsonrpc:'2.0',method:'call',id:1,params:{model:'project.project',method,args,kwargs:{}}}})
     const body=await response.json()
     assert.ok(!body.error)
     return body.result
   }
   const [project]=await rpc('read',[[id],['name','partner_id']])
   assert.equal(project.name,name)
   assert.equal(project.partner_id[0],ids[0])
   assert.ok(await rpc('write',[[id],{partner_id:ids[1],name:name+' revised'}]))
   const refreshed=tab.waitForResponse(r=>r.url().includes('/register/projects?'))
   await native.close()
   await tab.bringToFront()
   await tab.evaluate(()=>window.dispatchEvent(new Event('focus')))
   const updated=(await (await refreshed).json()).rows.find(p=>p.id===id)
   assert.equal(updated.partner_id[0],ids[1])
   await tab.locator('tbody').getByText(name+' revised').waitFor()
   console.log('Same project ID, native form, customer and name round trip passed')
   return
 }
 if(process.argv.includes('odoo')){
   for(const name of ['Project','Inventory']){
     await tab.getByRole('button',{name:'Odoo apps'}).click()
     const picker=tab.getByRole('dialog',{name:'Odoo apps'})
     const link=picker.getByRole('link',{name,exact:true})
     await link.waitFor({timeout:15000})
     const search=picker.getByLabel('Find an app')
     await search.fill(name)
     await link.waitFor()
     await search.fill('')
     console.log('Apps',await picker.getByRole('link').count())
     const pending=tab.context().waitForEvent('page')
     await link.click()
     const native=await pending
     await native.locator('.o_web_client .o_action_manager .o_control_panel').first().waitFor({timeout:90000})
     console.log(name,native.url().split('?')[0],await native.locator('.o_menu_brand').first().innerText())
     assert.ok(native.url().startsWith(host+'/odoo/'))
     assert.ok(tab.url().startsWith(host+'/fieldhub'))
     await native.close()
   }
   return
 }
 if(process.argv.includes('options')){
   await tab.getByRole('button',{name:'Appearance',exact:true}).click()
   const prefs=tab.locator('[aria-labelledby="appearance-modal-title"]')
   await prefs.getByText('Sage Eco',{exact:true}).first().click()
   await prefs.getByText('Compact',{exact:true}).first().click()
   await prefs.getByText('High Contrast',{exact:true}).first().click()
   await prefs.getByText('Apply Appearance').click()
   await prefs.waitFor({state:'hidden'})
   await tab.reload()
   await tab.locator('.shell.sage.compact.gridpaper').waitFor()
   await tab.locator('aside [data-view=projects]').click()
   await tab.locator('tbody tr').first().waitFor()
   const pending=tab.waitForEvent('download')
   await tab.getByText('Export page CSV').click()
   const file=await pending
   assert.match(fs.readFileSync(await file.path(),'utf8'),/mep_client/)
   console.log('Appearance preferences and CSV verified')
   const menu=await tab.locator('aside button[data-view]').evaluateAll(els=>els.map(el=>el.dataset.view))
   assert.equal(new Set(menu).size,menu.length)
   console.log('Unique views',menu.length)
 }
 if(process.argv.includes('pdf')){
   assert.equal(host,'http://127.0.0.1:8078')
   assert.equal(process.env.ORBIT_DATABASE,'fh_ui_162')
   const folder=process.env.FIELDHUB_TEST_PDFS
   const files=fs.readdirSync(folder).filter(n=>n.endsWith('.pdf'))
   assert.ok(files.length)
   await tab.locator('aside [data-view="documents"]').click()
   await tab.locator('main[aria-busy=false]').waitFor()
   for(const name of files){
     const title='Source review '+Date.now()
     const file=path.join(folder,name)
     await tab.getByRole('button',{name:'New pdf document',exact:true}).click()
     await tab.locator('form input[name=name]').fill(title)
     const project=await tab.locator('form select option').filter({hasText:/^QA projects /}).first().getAttribute('value')
     assert.ok(project)
     await tab.locator('form select').selectOption(project)
     await tab.locator('form input[type=file]').setInputFiles(file)
     const saved=tab.waitForResponse(r=>r.url().endsWith('/create/documents'))
     await tab.getByRole('button',{name:'Save',exact:true}).click()
     const response=await saved
     assert.equal(response.status(),200)
     await tab.locator('tbody').getByText(title,{exact:true}).first().click()
     const url=await tab.getByText('Download original').getAttribute('href')
     const downloaded=await tab.request.get(host+url)
     assert.ok((await downloaded.body()).equals(fs.readFileSync(file)))
     await tab.locator('canvas[data-page="1"]').waitFor()
     console.log('Original bytes verified',await tab.locator('.drawing .tools span').innerText())
     await tab.getByLabel('Next PDF page').click()
     await tab.locator('canvas[data-page="2"]').waitFor()
     await tab.getByLabel('Zoom in').click()
     await tab.getByLabel('Previous PDF page').click()
     await tab.locator('canvas[data-page="1"]').waitFor()
     await tab.getByLabel('Close',{exact:true}).click()
   }
   return
 }
 if(process.argv.includes('forms')){
   assert.equal(host,'http://127.0.0.1:8078')
   assert.equal(process.env.ORBIT_DATABASE,'fh_ui_162')
   const suffix=Date.now().toString()
   for(const [key,caption] of Object.entries({projects:'project',tasks:'task',updates:'daily log',punchlist:'snag',rfis:'rfi',incidents:'safety incident'})){
     await tab.locator('aside [data-view="'+key+'"]').click()
     await tab.locator('main[aria-busy=false]').waitFor()
     await tab.getByRole('button',{name:'New '+caption,exact:true}).click()
     const title='QA '+key+' '+suffix
     await tab.locator('form input[name=name]').fill(title)
     if(key==='tasks'){await tab.locator('input[name=start]').fill('2031-02-01');await tab.locator('input[name=due]').fill('2031-02-07')}
     if(key!=='projects')await tab.locator('form select[name=project]').selectOption({label:'QA projects '+suffix})
     const saved=tab.waitForResponse(r=>r.url().endsWith('/create/'+key))
     await tab.getByRole('button',{name:'Save',exact:true}).click()
     assert.equal((await saved).status(),200)
     await tab.locator('tbody').getByText(title,{exact:true}).first().waitFor()
     console.log('Saved via form',key)
   }
   await tab.getByRole('button',{name:'Theme',exact:true}).click()
   await tab.reload()
   await tab.locator('.shell.dark').waitFor()
   await tab.keyboard.press('Control+k')
   await tab.getByPlaceholder('Search workspaces and projects').fill('Schedule')
   await tab.locator('[role=dialog]').getByRole('button',{name:'Schedule'}).click()
   await tab.getByRole('button',{name:'Gantt',exact:true}).click()
   await tab.locator('.gantt').getByText('QA tasks '+suffix).waitFor()
   await tab.getByRole('button',{name:'Board',exact:true}).click()
   await tab.locator('.board').getByText('QA tasks '+suffix).waitFor()
   await tab.locator('.board').getByText('QA tasks '+suffix).click()
   tab.once('dialog',dialog=>dialog.accept())
   const complete=tab.waitForResponse(r=>r.url().endsWith('/complete'))
   await tab.getByRole('button',{name:'Complete task'}).click()
   assert.equal((await complete).status(),200)
   await tab.locator('.board section').filter({hasText:'Completed'}).getByText('QA tasks '+suffix).waitFor()
   console.log('Theme, palette and task board passed')
 }
 for(const item of await tab.locator('aside button[data-view]').all()){
   const view=await item.getAttribute('data-view')
   const register=['dashboard','calendar'].includes(view)?'tasks':view
   if(await item.evaluate(el=>el.classList.contains('active')))continue
   const response=tab.waitForResponse(r=>new URL(r.url()).pathname==='/fieldhub/api/register/'+register)
   await item.click()
   assert.equal((await response).status(),200,view)
   await tab.locator('main[aria-busy=false]').waitFor()
   assert.equal(await tab.locator('[role=alert]').count(),0)
   console.log('Opened',await item.getAttribute('data-view'))
 }
 await tab.reload()
 await tab.locator('#fh-app aside').waitFor()
 await tab.setViewportSize({width:390,height:844})
 await view(host+'/fieldhub','mobile')
 assert.ok(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 } finally {await browser.close()}
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
