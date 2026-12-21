const {chromium}=require('playwright-core')
const fs=require('node:fs'),path=require('node:path')
const host=process.env.FIELDHUB_TEST_URL||'http://127.0.0.1:8069'
const assert=require('node:assert/strict')
assert.match(host,/^http:\/\/127\.0\.0\.1:\d+$/)
async function run(){
 const browser=await chromium.launch({channel:'msedge',headless:true,
   env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('ORBIT_')&&!k.includes('PASSWORD')))})
 try {
 const tab=await browser.newPage({viewport:{width:1366,height:840}})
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
 await tab.locator('#fh-app aside').waitFor()
 if(process.argv.includes('odoo')){
   for(const name of ['Project','Inventory']){
     await tab.getByRole('button',{name:'Odoo apps'}).click()
     const picker=tab.getByRole('dialog',{name:'Odoo apps'})
     const link=picker.getByRole('link',{name,exact:true})
     await link.waitFor({timeout:15000})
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
     if(key!=='projects')await tab.locator('form select').selectOption({label:'QA projects '+suffix})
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
