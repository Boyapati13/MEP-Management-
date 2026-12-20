const {chromium}=require('playwright-core')
const fs=require('node:fs'),path=require('node:path')
const host=process.env.FIELDHUB_TEST_URL||'http://127.0.0.1:8069'
const assert=require('node:assert/strict')
assert.match(host,/^http:\/\/127\.0\.0\.1:\d+$/)
async function run(){
 const browser=await chromium.launch({channel:'msedge',headless:true})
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
 await view(host+'/','restored')
 await tab.locator('#fh-app aside').waitFor()
 for(const item of await tab.locator('aside button[data-view]').all()){
   await item.click()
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
