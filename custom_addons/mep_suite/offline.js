// No caching of authenticated pages, API bodies or session secrets.
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url)
  if(event.request.mode!=='navigate'||url.origin!==self.location.origin||url.pathname!=='/fieldhub')return
  event.respondWith(fetch(event.request).catch(()=>new Response(
    '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>FieldHub offline</title>'+
    '<main style="font:18px system-ui;margin:12vh auto;max-width:28em;padding:24px;color:#164262"><h1>FieldHub is offline</h1>'+
    '<p>Saved drafts stay in this browser. Reconnect and use the same account to sync.</p>'+
    '<a href="/fieldhub">Try again</a></main><script>window.addEventListener("online",()=>location.reload())</script>',
    {headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'}})))
})
async function send(){
  const tabs=await self.clients.matchAll({type:'window'})
  if(tabs.some(t=>new URL(t.url).pathname==='/fieldhub'&&t.visibilityState==='visible'))return
  const get=await fetch('/fieldhub/api/workspace',{cache:'no-store',redirect:'error'})
  if(!get.ok)throw Error('Sign in to sync')
  const session=await get.json()
  if(!session.syncOwner||!session.csrf)return
  const db=await new Promise((ok,no)=>{
    const req=indexedDB.open('fieldhub-site-drafts',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('pending',{keyPath:'id'}).createIndex('owner','owner')
    req.onsuccess=()=>ok(req.result)
    req.onerror=()=>no(req.error)
  })
  const access=(fn,mode='readonly')=>new Promise((ok,no)=>{
    const tx=db.transaction('pending',mode)
    const req=fn(tx.objectStore('pending'))
    tx.oncomplete=()=>ok(req.result)
    tx.onabort=()=>no(tx.error)
  })
  try{
    const rows=await access(store=>store.index('owner').getAll(session.syncOwner))
    for(const row of rows.sort((a,b)=>a.created-b.created)){
      if(!/^[a-z-]+$/.test(row.key))continue
      const body=new FormData()
      for(const [k,v] of row.fields)body.append(k,v)
      body.set('offline_owner',session.syncOwner)
      body.set('csrf_token',session.csrf)
      const res=await fetch('/fieldhub/api/create/'+row.key,{method:'POST',body,redirect:'error'})
      if(res.status>=500)throw Error('Server unavailable')
      if(!res.ok)continue
      const saved=await res.json()
      if(saved.id||saved.synced)await access(s=>s.delete(row.id),'readwrite')
    }
  }finally{db.close()}
}
self.addEventListener('sync',event=>{
  if(event.tag==='fieldhub-drafts')event.waitUntil(send())
})
