import {useEffect,useState,useRef} from 'react'

type Draft={id:string,owner:string,key:string,created:number,fields:[string,FormDataEntryValue][]}
const supported=new Set(['punchlist','tasks','updates','rfis','incidents','inspections','field-notes','ncrs','risks','actions','decisions'])
function transaction<T>(fn:(store:IDBObjectStore)=>IDBRequest<T>,write=false):Promise<T>{
 return new Promise((ok,no)=>{
   const open=indexedDB.open('fieldhub-site-drafts',1)
   open.onupgradeneeded=()=>open.result.createObjectStore('pending',{keyPath:'id'}).createIndex('owner','owner')
   open.onerror=()=>no(open.error)
   open.onsuccess=()=>{
     const db=open.result
     const tx=db.transaction('pending',write?'readwrite':'readonly')
     const req=fn(tx.objectStore('pending'))
     tx.oncomplete=()=>{db.close();ok(req.result)}
     tx.onabort=()=>{db.close();no(tx.error)}
   }
 })
}
export function useOffline(owner:string,refresh:()=>void){
 const [online,setOnline]=useState(navigator.onLine)
 const [status,setStatus]=useState('')
 const lock=useRef(false)
 async function enqueue(key:string,body:FormData){
   if(!owner||!supported.has(key))throw Error('This action requires a connection.')
   const fields:[string,FormDataEntryValue][]=[]
   body.forEach((value,k)=>{if(k!=='csrf_token'&&(typeof value==='string'||value.size))fields.push([k,value])})
   const id=String(body.get('submission'))
   await transaction(s=>s.put({owner,key,id,fields,created:Date.now()}),true)
   setStatus('Saved on this device. Waiting to sync.')
   if('serviceWorker' in navigator){
     void navigator.serviceWorker.getRegistration('/fieldhub').then(reg=>{
       if(reg?.scope===location.origin+'/fieldhub'&&'sync' in reg)
         return (reg.sync as {register:(tag:string)=>Promise<void>}).register('fieldhub-drafts')
     }).catch(()=>{})
   }
 }
 async function sync(){
   if(!owner||lock.current||!navigator.onLine)return
   lock.current=true
   let sent=0,failed=0
   try{
     const drafts:Draft[]=await transaction(s=>s.index('owner').getAll(owner))
     if(!drafts.length)return
     setStatus('Syncing '+drafts.length+' site records…')
     const check=await fetch('/fieldhub/api/workspace',{cache:'no-store',redirect:'error'})
     if(!check.ok)throw Error()
     const session=await check.json()
     if(session.syncOwner!==owner)throw Error()
     for(const draft of drafts.sort((a,b)=>a.created-b.created)){
       const body=new FormData()
       draft.fields.forEach(([k,v])=>body.append(k,v))
       body.set('csrf_token',session.csrf)
       body.set('offline_owner',owner)
       const res=await fetch('/fieldhub/api/create/'+draft.key,{method:'POST',body,redirect:'error'})
       if(!res.ok){failed++;continue}
       const data=await res.json()
       if(!data.id&&!data.synced){failed++;continue}
       await transaction(s=>s.delete(draft.id),true)
       sent++
     }
     setStatus(sent+' synced with Odoo'+(failed?' · '+failed+' retained for retry. Check access and project.':''))
   }catch{setStatus('Sync unavailable. Pending drafts stay on this device.')}
   finally{lock.current=false;if(sent)refresh()}
 }
 useEffect(()=>{
   function connected(){setOnline(true);void sync()}
   function disconnected(){setOnline(false)}
   window.addEventListener('online',connected)
   window.addEventListener('offline',disconnected)
   window.addEventListener('focus',connectedIfOnline)
   function connectedIfOnline(){if(navigator.onLine)connected()}
   if(owner){
     if('serviceWorker' in navigator)void navigator.serviceWorker.register('/fieldhub/offline.js',{scope:'/fieldhub'}).catch(()=>{})
     void sync()
   }
   return ()=>{
     window.removeEventListener('online',connected)
     window.removeEventListener('offline',disconnected)
     window.removeEventListener('focus',connectedIfOnline)
   }
 },[owner])
 return {online,status,sync,enqueue,supported}
}
