import {groupApps} from './appGroups'
import {useOffline} from './offline'
import React,{useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {CalendarDays,Menu,Plus,Search,Sun,Moon,RefreshCw,LogOut,ArrowUpRight,Grid2X2,Command,Building2,X,ChevronRight,ChevronLeft,ClipboardCheck,Clock3,ListTodo,UserRoundCheck} from 'lucide-react'
import {DOMAINS,ROUTE_ITEMS} from '../app/routes'
import {Calendar} from '../erp/calendar'
import {Gantt} from './Gantt'
import {Drawing} from './Drawing'
import {AppearanceModal,THEME_OPTIONS,type AppearanceSettings} from '../components/AppearanceModal'
import {businessSections} from '../erp/businessSections'
import {Palette,Download} from 'lucide-react'

const defaults:AppearanceSettings={theme:'blueprint',density:'comfortable',gridEnabled:true,gridStrength:'subtle'}
const businessRoutes=Object.entries(businessSections).flatMap(([group,items])=>items
 .filter(([id])=>!ROUTE_ITEMS.some(r=>r.id===id)&&!['calendar','people','orders','attendance','warehouses'].includes(id))
 .map(([id,icon,label])=>({id,icon,label,domain:'business:'+group})))
const domains=[
 ...DOMAINS.filter(d=>d.id!=='settings'),
 ...Object.keys(businessSections).map(g=>({id:'business:'+g,label:g})),
 ...DOMAINS.filter(d=>d.id==='settings')
]
import {dayKey} from '../workPriorities'
import './workspace.css'

type Register={columns:string[],create:boolean,model:string}
type Data={syncOwner:string,registers:Record<string,Register>,user:string,roles:string[],company:string,brand:string,uid:number,companyId:number,csrf:string,maintenance:boolean,currency:string,budgetAllowed:boolean,projects:{id:number,name:string}[],stats:Record<string,number>}
type Row={id:number,name:string,state:string,date_deadline:string,project_id:[number,string],[key:string]:unknown}
const metrics=[
 ['open','Open tasks',ListTodo],['overdue','Overdue',Clock3],['mine','Assigned to me',UserRoundCheck],['done','Completed',ClipboardCheck]
] as const
const projectItems:Record<string,string>={'work-packages':'Work package',selections:'Selection',inspections:'Inspection','field-notes':'Field note',actions:'Action',decisions:'Decision'}
const labels:Record<string,string>={...projectItems,projects:'Project',tasks:'Task',updates:'Daily log',punchlist:'Snag',rfis:'RFI',incidents:'Safety incident',documents:'PDF document',submittals:'Submittal',ncrs:'NCR',risks:'Risk',commissioning:'Commissioning check',handover:'Handover','site-instructions':'Site instruction'}
const states:Record<string,string>={'01_in_progress':'In progress','02_changes_requested':'Changes requested','03_approved':'Approved','04_waiting_normal':'Waiting','1_done':'Completed','1_canceled':'Cancelled'}
const display=(x:unknown)=>Array.isArray(x)?String(x[1]||'—'):x===false||x==null?'—':states[String(x)]||String(x)
const column=(x:string)=>x==='mep_client'?'Legacy client text':x==='partner_id'?'Contact':x.replace(/^(mep_|display_|fieldhub_)/,'').replace(/_id$/,'').replaceAll('_',' ')
async function api(url:string,options:RequestInit={}){
 const res=await fetch('/fieldhub/api/'+url,{...options,cache:'no-store',credentials:'same-origin'})
 if(res.redirected||res.status===401){location.replace('/web/login?redirect=/fieldhub');throw Error('Sign in again.')}
 if(res.status===409)throw Error('This submission or contract file has already been saved. Check Projects before retrying.')
 if(!res.ok)throw Error(res.status===403?'Access denied. Check your role and project membership.':'Request failed ('+res.status+'). Refresh before retrying.')
 return res.json()
}
function OdooApps(){
 type AppMenu={id:number,appID:number,name:string,actionID:number,actionPath:string|false,xmlid:string}
 const dialog=React.useRef<HTMLDialogElement>(null)
 const [apps,setApps]=useState<AppMenu[]>([])
 const [status,setStatus]=useState('')
 const [query,search]=useState('')
 const groups=groupApps(apps,query)
 async function open(){
   search('')
   dialog.current?.showModal()
   setStatus('Loading apps…')
   setApps([])
   try{
     const response=await fetch('/web/webclient/load_menus/fieldhub',{cache:'no-store'})
     if(!response.ok)throw Error()
     const menus:Record<string,AppMenu>=await response.json()
     const available=Object.values(menus).filter(m=>m.id===m.appID && Number.isInteger(m.actionID) && m.xmlid!=='mep_core.root')
     setApps(available)
     setStatus(available.length?'':'No other apps are available for this account.')
   }catch{setStatus('Could not load apps. Refresh FieldHub and try again.')}
 }
 return <><button className="odoo-open" aria-label="Odoo apps" onClick={open}><Grid2X2 size={16}/>Odoo<span>apps</span></button>
 <dialog ref={dialog} className="odoo-picker" aria-label="Odoo apps">
 <div className="line"><h2>Odoo apps</h2><div className="grow"/><button aria-label="Close apps" onClick={()=>dialog.current?.close()}><X/></button></div>
 <p>Open an app in a new tab with your FieldHub login.</p>
 <input type="search" aria-label="Find an app" placeholder="Find an app or workflow" value={query} onChange={e=>search(e.target.value)}/>
 <div role="status">{status||(!groups.length?'No matching apps':'')}</div>
 {groups.map(group=><section key={group.title}><h3>{group.title}</h3>
 <div className="odoo-links">{group.items.map(m=><a key={m.id} href={'/odoo/'+(m.actionPath && /^[a-z0-9_-]+$/i.test(m.actionPath)?m.actionPath:'action-'+m.actionID)}
 target="_blank" rel="noopener" onClick={()=>dialog.current?.close()}>{m.name}<ArrowUpRight size={15}/></a>)}</div></section>)}
 </dialog></>
}
function SnagPhoto(){
 const [preview,setPreview]=useState('')
 const camera=React.useRef<HTMLInputElement>(null)
 const file=React.useRef<HTMLInputElement>(null)
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview)},[preview])
 function choose(f?:File){
   if(!file.current)return
   const files=new DataTransfer()
   if(f)files.items.add(f)
   file.current.files=files.files
   setPreview(f?URL.createObjectURL(f):'')
 }
 return <>
 <button className="primary" type="button" onClick={()=>camera.current?.click()}>Take photo</button>
 <input style={{display:'none'}} ref={camera} type="file" accept="image/*" capture="environment" onChange={e=>choose(e.target.files?.[0])}/>
 <label>Or upload a photo · JPEG, PNG or WebP up to 12 MB<input ref={file} type="file" name="photo" accept="image/jpeg,image/png,image/webp" onChange={e=>choose(e.target.files?.[0])}/></label>
 {preview&&<><img alt="Snag preview" src={preview}/><button type="button" onClick={()=>choose()}>Remove photo</button></>}</>
}
type ContractRows={boq:Record<string,string>[],tasks:Record<string,string>[],warnings:string[]}
function Contract({data,busy,reading}:{data:Data,busy:boolean,reading:(active:boolean)=>void}){
 const picker=React.useRef<HTMLInputElement>(null)
 const [files,setFiles]=useState<File[]>([])
 function reset(){
   fill({...manual.current})
   setFiles([]);setTables({boq:[],tasks:[],warnings:[]});setPage({boq:0,tasks:0});message('')
 }
 const [tables,setTables]=useState<ContractRows>({boq:[],tasks:[],warnings:[]})
 const [page,setPage]=useState({boq:0,tasks:0})
 const [status,message]=useState('')

 const [fields,fill]=useState<Record<string,string>>({})
 const manual=React.useRef<Record<string,string>>({})
 const labels:Record<string,string>={name:'Name',code:'Project code',client:'Client in contract',contract_type:'Contract type',contractor:'Main contractor',consultant:'Consultant',subcontractor:'Subcontractor',location:'Location',city:'City',country:'Country',start_date:'Start date',end_date:'End date',scope:'Scope of work',trades:'Trades'}
 async function extract(e:React.ChangeEvent<HTMLInputElement>){
   const input=e.currentTarget
   const selected=Array.from(input.files||[])
   reset()
   if(!selected.length)return
   if(selected.length>5||selected.some(f=>!f.size||f.size>12*1024*1024)){
     input.value=''
     message('Choose up to five non-empty documents, each 12 MB or smaller.')
     return
   }
   setFiles(selected)
   const body=new FormData()
   selected.forEach(file=>body.append('contract',file));body.set('csrf_token',data.csrf)
   reading(true);message('Reading contract…')
   try{
     const {tables:parsed,...values}=await api('contract',{method:'POST',body})
     setTables(parsed)
     fill({...values,...manual.current})
     message(Object.keys(values).length||parsed.tasks.length||parsed.boq.length?'Review the suggested details. Dates with slashes use day/month/year. Existing entries were kept.':'No labeled details found. Type them below. Check image clarity and the original document.')
   }catch{
     input.value='';setFiles([])
     message('Documents could not be read. No files are attached. Check the format and try again.')
   }
   finally{reading(false)}
 }
 const input=(key:string)=>({name:key,value:fields[key]||'',onChange:(e:React.ChangeEvent<HTMLInputElement|HTMLTextAreaElement>)=>{manual.current[key]=e.target.value;fill({...fields,[key]:e.target.value})}})
 return <><section className="project-upload">
 <h3>Upload documents</h3>
 <p>Select the contract, BOQ and programme together to fill in project details, or enter them manually below.</p>
 <input ref={picker} aria-label="Upload documents" multiple name="contract" type="file" accept=".pdf,.docx,.xlsx,.txt,.csv,.png,.jpg,.jpeg" disabled={busy} onChange={extract}/>
 <small>Up to 5 files, 12 MB each · PDF, DOCX, XLSX, CSV, TXT, PNG or JPG. Scans use local English OCR.</small>
 {files.length>0&&<><ul>{files.map((f,i)=><li key={i}>{f.name}</li>)}</ul>
 <p>Saving attaches these files for users with project access.</p>
 <button type="button" disabled={busy} onClick={()=>{if(picker.current)picker.current.value='';reset()}}>Clear documents</button></>}
 <p role="status">{status}</p>
 </section>
 <input type="hidden" name="tables" value={JSON.stringify({boq:tables.boq,tasks:tables.tasks})}/>
 {files.length>0&&!busy&&<section className="contract-preview">
 <h3>Contract review</h3>
 {tables.warnings.length>0&&<details><summary>{tables.warnings.length} items to verify</summary>{tables.warnings.map((w,i)=><p key={i}>{w}</p>)}</details>}
 {(['boq','tasks'] as const).map(k=>{
   const rows=tables[k],offset=page[k]*8
   return <div key={k} className="my-4"><strong>{k==='boq'?'BOQ':'Schedule'} · {rows.length}</strong>
   {!rows.length?<p>No rows detected. Check the original document.</p>:<>
   {k==='boq'&&<label>Confirm BOQ currency ({data.currency})<input name="table_currency" required pattern={data.currency} defaultValue={fields.currency||data.currency} key={fields.currency} placeholder={data.currency}/></label>}
   <div className="overflow-auto"><table><thead><tr>{Object.keys(rows[0]).map(c=><th key={c}>{c==='after'?'Predecessors':c==='ref'?'Task ID':c}</th>)}<th>Include</th></tr></thead>
   <tbody>{rows.slice(offset,offset+8).map((row,i)=><tr key={offset+i}>{Object.entries(row).map(([c,v])=><td key={c}>
   <input aria-label={k+' '+(offset+i+1)+' '+c} style={{minWidth:c==='name'?230:110}} value={v} required={['item','name','qty'].includes(c)}
   type={['start','end'].includes(c)?'date':['rate','qty','amount'].includes(c)?'number':'text'} min="0" step="any"
   onChange={e=>{const value=e.target.value;setTables({...tables,[k]:rows.map((r,j)=>j===offset+i?{...r,[c]:value}:r)})}}/></td>)}
   <td><button type="button" onClick={()=>{setTables({...tables,[k]:rows.filter((_,j)=>j!==offset+i)});setPage({...page,[k]:0})}}>Exclude</button></td></tr>)}</tbody></table></div>
   {rows.length>8&&<div className="tools"><button type="button" disabled={!offset} onClick={()=>setPage({...page,[k]:page[k]-1})}>Previous</button>{offset+1}–{Math.min(rows.length,offset+8)}<button type="button" disabled={offset+8>=rows.length} onClick={()=>setPage({...page,[k]:page[k]+1})}>Next</button></div>}</>}
   </div>
 })}
 <small>Save creates the project and all included rows. Check the currency, dates and totals. Unpriced items carry a note and zero in missing numeric fields. Rate-only lines have zero order quantity. No invoices or payments are posted.</small>
 </section>}
 <fieldset disabled={busy}><legend>Project details</legend>
 {Object.entries(labels).map(([k,label])=><label key={k}>{label}{k==='scope'?<textarea {...input(k)} maxLength={2000}/>:<input {...input(k)} required={k==='name'} type={k.endsWith('_date')?'date':'text'} maxLength={200}/>}</label>)}
 {data.budgetAllowed&&<><label>Budget ({data.currency})<input {...input('budget')} type="number" step="0.01" min="0"/></label>
 <label>Currency<input {...input('currency')} required={!!fields.budget} pattern={data.currency} placeholder={data.currency}/></label></>}
 <ProjectCustomer key={fields.client||''} client={fields.client||''}/></fieldset></>
}
function ProjectCustomer({client}:{client:string}){
 const [query,search]=useState(client)
 const [options,setOptions]=useState<{id:number,display_name:string}[]>([])
 const [error,setError]=useState(false)
 useEffect(()=>{
   const c=new AbortController()
   const timer=setTimeout(()=>api('project-customers?q='+encodeURIComponent(query),{signal:c.signal})
     .then(result=>{if(!c.signal.aborted)setOptions(result)})
     .catch(()=>{if(!c.signal.aborted)setError(true)}),200)
   return ()=>{clearTimeout(timer);c.abort()}
 },[query])
 return <><label>Find an Odoo contact<input type="search" value={query} onChange={e=>{setOptions([]);setError(false);search(e.target.value)}}/></label>
 <label>Project customer<select name="customer" key={query+':'+options.length} defaultValue={client&&query===client&&options.length===1&&options[0].display_name.trim().toLowerCase()===client.trim().toLowerCase()?String(options[0].id):''}><option value="">No customer selected</option>
 {options.map(p=><option key={p.id} value={p.id}>{p.display_name} (#{p.id})</option>)}</select></label>
 {error&&<p role="alert">Could not load contacts.</p>}</>
}
function Tools({tool,data,project,close,go}:{tool:string,data:Data,project:string,close:()=>void,go:(v:string)=>void}){
 const [msg,message]=useState('')
 const [sites,setSites]=useState<{id:number,name:string,project_id:[number,string]}[]>([])
 const [history,setHistory]=useState<{id:number,date:string,author:string,text:string}[]>([])
 const [site,select]=useState(''),[busy,wait]=useState(false)
 useEffect(()=>{
   if(tool==='punch-clock')api('clock').then(r=>{
     setSites(r.sites);message(!r.employee?'Link your login to an employee in Odoo.':!r.sites.length?'No assigned sites.':r.employee)
   }).catch(()=>message('Clock access requires an eligible role and site access.'))
   if(tool==='audit'&&project)api('project-history?project='+project).then(rows=>{
     setHistory(rows);if(!rows.length)message('No project messages yet.')
   }).catch(()=>message('Project history unavailable.'))
 },[tool,project])
 async function punch(mode:string){
   wait(true);message('Checking your location…')
   try{
     const pos=await new Promise<GeolocationPosition>((ok,no)=>navigator.geolocation.getCurrentPosition(ok,no,{enableHighAccuracy:true,timeout:15000}))
     const {latitude,longitude,accuracy}=pos.coords
     await api('clock',{method:'POST',body:new URLSearchParams({mode,site_id:site,lat:String(latitude),lng:String(longitude),accuracy:String(accuracy),csrf_token:data.csrf})})
     message('Clocked '+mode+'.')
   }catch{message('Check location permission, site boundary, current attendance and payroll locks.')}
   finally{wait(false)}
 }
 return <div className="shade"><section className="panel dialog" role="dialog" aria-modal="true">
 <div className="line"><h2>{ROUTE_ITEMS.find(r=>r.id===tool)?.label||'Accounting and payroll'}</h2><button aria-label="Close tool" disabled={busy} onClick={close}><X/></button></div>
 {tool==='audit'&&<><p>{project?'Latest project messages and tracked events':'Choose a project from the header first.'}</p>{history.map(m=><div className="py-2" key={m.id}><small>{m.date} UTC · {m.author}</small>{m.text}</div>)}</>}
 {tool==='punch-clock'&&<><p>Location is checked when you clock in or out.</p><select aria-label="Assigned site" value={site} onChange={e=>select(e.target.value)}><option value="">Select assigned site</option>{sites.map(s=><option key={s.id} value={s.id}>{s.project_id[1]} · {s.name}</option>)}</select>
 <div className="tools">{['in','out'].map(m=><button key={m} className="primary" disabled={!site||busy} onClick={()=>punch(m)}>Clock {m}</button>)}</div></>}
 {['setup-checklist','postings'].includes(tool)&&(tool==='postings'?['payroll','entries','payments','invoices','bills']:['users','workers','projects','sites','worker-assignments','warehouse','products']).filter(k=>data.registers[k]).map(k=><button className="quick" key={k} onClick={()=>{close();go(k)}}>{ROUTE_ITEMS.find(r=>r.id===k)?.label||businessRoutes.find(r=>r.id===k)?.label||k}</button>)}
 {tool==='setup-checklist'&&<a href="/odoo/settings" target="_blank" rel="noopener">Company settings ↗</a>}
 <p role="status">{msg}</p></section></div>
}
function App(){
 const [tool,setTool]=useState('')
 const submission=React.useRef('')
 const [data,setData]=useState<Data>(),[list,setList]=useState<{rows:Row[],total:number}>({rows:[],total:0})
 const [view,setView]=useState('dashboard'),[project,setProject]=useState(''),[page,setPage]=useState(0),[filter,setFilter]=useState(''),[q,search]=useState('')
 const [readingFiles,setReadingFiles]=useState(false)
 const [busy,loading]=useState(true),[rev,reload]=useState(0),[error,fail]=useState(''),[modal,show]=useState(''),[saving,save]=useState(false)
 const [menu,toggle]=useState(false),[palette,find]=useState(''),[board,setBoard]=useState(false),[gantt,setGantt]=useState(false),[record,inspect]=useState<Row>()
 const [appearance,configure]=useState<AppearanceSettings>(defaults)
 const [styles,customize]=useState(false)
 const pref=data?'fieldhub:'+data.companyId+':'+data.uid:''
 useEffect(()=>{
   if(!pref)return
   try {
     const stored=JSON.parse(localStorage.getItem(pref+':style')||'null')
     configure(stored||{...defaults,theme:localStorage.getItem(pref)==='dark'?'dark':'blueprint',gridEnabled:localStorage.getItem(pref+'grid')!=='off'})
   }catch{configure(defaults)}
 },[pref])
 function apply(settings:AppearanceSettings){
   configure(settings);localStorage.setItem(pref+':style',JSON.stringify(settings))
 }
 const offline=useOffline(data?.syncOwner||'',()=>reload(n=>n+1))
 const key=['dashboard','calendar'].includes(view)?'tasks':view
 useEffect(()=>{
   function refresh(){
     if(saving||modal&&modal!=='record')return
     if(modal==='record'){show('');inspect(undefined)}
     reload(n=>n+1)
   }
   window.addEventListener('focus',refresh)
   return ()=>window.removeEventListener('focus',refresh)
 },[modal,saving])
 useEffect(()=>{
   const c=new AbortController(), options={signal:c.signal}
   if(!navigator.onLine){loading(false);setList({rows:[],total:0});return}
   loading(true);fail('');setList({rows:[],total:0})
   const timer=setTimeout(async()=>{
     try{
       const d:Data=await api('workspace?project='+project,options)
       if(!c.signal.aborted)setData(d)
       if(d.registers[key]){
         const result=await api('register/'+key+'?'+new URLSearchParams({project,page:String(page),q,task_filter:filter}),options)
         if(project&&page===0&&['tasks','boq'].includes(key)&&result.total<=2000&&result.total>100){
           const pages=Math.ceil(result.total/100)
           for(let p=1;p<pages;p++){
             const more=await api('register/'+key+'?'+new URLSearchParams({project,page:String(p),q,task_filter:filter}),options)
             result.rows.push(...more.rows)
           }
           if(new Set(result.rows.map((r:Row)=>r.id)).size!==result.total||result.rows.length!==result.total)
             throw Error('Records changed while loading. Refresh this project.')
         }
         if(!c.signal.aborted)setList(result)
       }
     }catch(e){if(!c.signal.aborted)fail((e as Error).message)}
     finally{if(!c.signal.aborted)loading(false)}
   },q?220:0)
   return ()=>{clearTimeout(timer);c.abort()}
 },[view,project,page,filter,q,rev])
 useEffect(()=>{
   const handler=(e:KeyboardEvent)=>{
     if(readingFiles)return
     if(e.key==='Escape'&&!saving){show('');inspect(undefined)}
     if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!saving){e.preventDefault();find('');show('search')}
   }
   window.addEventListener('keydown',handler)
   return ()=>window.removeEventListener('keydown',handler)
 },[saving,readingFiles])
 function go(v:string,f='',text=''){
    setView(v);setFilter(f);search(text);setPage(0);show('');inspect(undefined);setBoard(false);setGantt(false);if(innerWidth<850)toggle(false)
 }
 if(!data)return <div className="p-8">{error||'Opening FieldHub…'} {error&&<button onClick={()=>reload(rev+1)}>Retry</button>}</div>
 const d=data
 const nativeLinks:Record<string,string>={messages:project?'m-project.project/'+project:'discuss','octo-inbox':'discuss','admin-profile':'m-res.users/'+d.uid}
 if(d.maintenance)nativeLinks.companies='companies'
 const tools=['audit',...(d.registers.sites?['punch-clock']:[]),...(d.maintenance?['setup-checklist']:[])]
 const routes=[...ROUTE_ITEMS,...businessRoutes,{id:'incidents',domain:'technical',icon:ClipboardCheck,label:'Safety incidents'},{id:'reports',domain:'controls',icon:ListTodo,label:'Reports'},{id:'calendar',domain:'delivery',icon:CalendarDays,label:'Calendar'}].filter(r=>r.id==='dashboard'||d.registers[r.id==='calendar'?'tasks':r.id])
 const title=(id:string)=>routes.find(r=>r.id===id)?.label||id
 const name=d.projects.find(p=>String(p.id)===project)?.name||'All projects'
 const reg=d.registers[key]
 const cols=reg?.columns.filter(c=>c!=='user_ids').map(c=>c==='depend_on_ids'?'predecessors':c)||[]
 const {open=0,done=0}=d.stats, total=open+done
 const progress=total?Math.round(done*100/total):0
 const openRecord=(r:Row)=>{inspect(r);show('record')}
 const newItem=(id:string)=>{submission.current=crypto.randomUUID();fail('');show(id)}
 async function finish(id:number){
   if(saving||!confirm('Mark this task as completed?'))return
   save(true);fail('')
   try {
     await api('task/'+id+'/complete',{method:'POST',body:new URLSearchParams({csrf_token:d.csrf})})
     inspect(undefined);show('');reload(rev+1)
   }catch(e){fail((e as Error).message)}
   finally{save(false)}
 }
 async function submit(e:React.FormEvent<HTMLFormElement>){
   e.preventDefault();if(saving||readingFiles)return
   const body=new FormData(e.currentTarget);body.set('csrf_token',d.csrf)
   if(modal==='projects'){
     const rows:Record<string,string>[]=JSON.parse(String(body.get('tables'))).tasks
     const refs=new Map<string,number>()
     for(const [i,row] of rows.entries()){
       const id=row.ref?.trim().toLowerCase()
       if(id&&refs.has(id)){fail('Duplicate task ID '+id);return}
       if(id)refs.set(id,i)
     }
     const pending=new Map<number,number[]>()
     for(const [i,row] of rows.entries()){
       const deps:number[]=[]
       for(const s of (row.after||'').toLowerCase().split(/[,;]/)){
         const id=s.trim()
         if(!id)continue
         const parent=refs.get(id)??refs.get(id.replace(/fs$/,'').trim())
         if(parent===undefined||parent===i){fail('Check predecessor '+id+' on task '+(i+1));return}
         deps.push(parent)
       }
       if(deps.length)pending.set(i,deps)
     }
     while(pending.size){
       const count=pending.size
       for(const [i,parents] of pending)if(parents.every(p=>!pending.has(p)))pending.delete(i)
       if(count===pending.size){fail('Circular task dependency. Review predecessors.');return}
     }
     if(e.currentTarget.querySelector('fieldset:disabled'))return
     if(body.get('client')&&!body.get('customer'))body.set('detail',String(body.get('client')))
     if(String(body.get('end_date'))&&String(body.get('start_date'))>String(body.get('end_date'))){fail('End date must follow start date.');return}
   }
   if(modal==='documents'){
     const file=body.get('drawing')
     if(!(file instanceof File)||file.size>25*1024*1024){fail('Choose a PDF up to 25 MB.');return}
   }
   body.set('submission',submission.current)
   save(true);fail('')
   try{
     if(!navigator.onLine){
       await offline.enqueue(modal,body)
       show('');return
     }
     const result=await api('create/'+modal,{method:'POST',body})
     setProject(modal==='projects'?String(result.id):String(body.get('project')))
     go(modal);reload(rev+1)
   }catch(e){fail((e as Error).message)}
   finally{save(false)}
 }
 const actions=Object.keys(labels).filter(k=>d.registers[k]?.create&&(k==='projects'||d.projects.length))
 const tasks=(items:Row[])=>items.map(r=><button key={r.id} className="task" onClick={()=>openRecord(r)}>
   <i className={r.state==='1_done'?'green':''}/><span className="grow text-left">{r.name}<small>{display(r.project_id)}</small></span><span>{r.date_deadline||'No deadline'}</span><ChevronRight size={14}/></button>)
 const pagination=list.total>100&&list.total>list.rows.length&&<div className="tools"><button disabled={!page} onClick={()=>setPage(page-1)} aria-label="Previous page"><ChevronLeft/></button>{page*100+1}–{page*100+list.rows.length} of {list.total}<button aria-label="Next page" disabled={(page+1)*100>=list.total} onClick={()=>setPage(page+1)}><ChevronRight/></button></div>
 function exportPage(){
   const cell=(value:unknown)=>{
     let text=value===false||value==null?'':display(value)
     if(typeof value==='string'&&/^\s*[=+@-]/.test(text)||Array.isArray(value)&&/^\s*[=+@-]/.test(text))text="'"+text
     return '"'+text.replaceAll('"','""')+'"'
   }
   const csv=[cols,...list.rows.map(r=>cols.map(c=>r[c]))].map(row=>row.map(cell).join(',')).join('\r\n')
   const link=document.createElement('a')
   link.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}))
   link.download=key+'-'+(page+1)+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
 }
 const style=THEME_OPTIONS.find(t=>t.id===appearance.theme)||THEME_OPTIONS[0]
 const opacity={'subtle':24,'standard':52,'high-contrast':95}[appearance.gridStrength]
 const vars={'--bg':style.paperColor,'--accent':style.accent,'--rule':'color-mix(in srgb,'+style.gridColor+' '+opacity+'%,transparent)'} as React.CSSProperties
 return <div style={vars} className={'shell '+style.id+' '+appearance.density+(appearance.gridEnabled?' gridpaper':'')+(menu?' flipped':'')}>
 <aside>
   <div className="brand"><b><Building2/></b><strong>{d.brand}</strong><button className="mobile" onClick={()=>toggle(false)} aria-label="Close menu"><X/></button></div>
   <nav>{domains.map(domain=>{
     const items=routes.filter(r=>r.domain===domain.id)
     return !!items.length&&<section key={domain.id}><small>{domain.label}</small>{items.map(r=><button title={r.label} data-view={r.id} className={view===r.id?'active':''} key={r.id} onClick={()=>go(r.id)}><r.icon size={17}/><span>{r.label}</span></button>)}</section>
   })}<section><small>Connected tools</small>{ROUTE_ITEMS.filter(r=>nativeLinks[r.id]||tools.includes(r.id)).map(r=><button key={r.id} onClick={()=>nativeLinks[r.id]?window.open('/odoo/'+nativeLinks[r.id],'_blank','noopener'):setTool(r.id)}><r.icon size={17}/><span>{r.label}{nativeLinks[r.id]?' ↗':''}</span></button>)}
   {d.registers.entries&&<button onClick={()=>setTool('postings')}><Building2 size={17}/><span>Accounting and payroll</span></button>}</section></nav>
   <footer><strong>{d.user}</strong><small>{d.roles.join(' · ')||d.company}</small><a href="/web/session/logout?redirect=/fieldhub"><LogOut size={15}/> Sign out</a></footer>
 </aside>
 <div className="work">
 <header><button aria-label="Toggle navigation" onClick={()=>toggle(!menu)}><Menu/></button>
 <select aria-label="Project" value={project} onChange={e=>{setProject(e.target.value);go(view)}}><option value="">All projects</option>{d.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
 <div className="grow"/><OdooApps/><button className="finder" aria-label="Find workspace" onClick={()=>{find('');show('search')}}><Search/><span>Find a workspace</span><Command size={13}/></button>
 <button aria-label="Refresh" onClick={()=>reload(rev+1)}><RefreshCw className={busy?'animate-spin':''}/></button>
 <button aria-label="Appearance" title="Appearance" onClick={()=>customize(true)}><Palette/></button>
 <button aria-label="Theme" onClick={()=>apply({...appearance,theme:style.isDark?'blueprint':'dark'})}>{style.isDark?<Sun/>:<Moon/>}</button></header>
 <AppearanceModal isOpen={styles} settings={appearance} onClose={()=>customize(false)} onApply={apply} onReset={()=>apply(defaults)}/>
 <main aria-busy={busy}>
 {(!offline.online||offline.status)&&<div className="panel mb-4" role="status">{!offline.online&&<strong>Offline · keep this tab open. </strong>}{offline.status}{offline.online&&<button onClick={()=>void offline.sync()}>Retry sync</button>}</div>}
 {tool&&<Tools tool={tool} data={d} project={project} close={()=>setTool('')} go={go}/>}
 <div className="line mb-6"><div><small>{d.company} / {name}</small><h1>{view==='dashboard'?'Project overview':title(view)}</h1></div>
 {view==='dashboard'?actions.length>0&&<div className="tools">{actions.includes('projects')&&<button className="primary" onClick={()=>newItem('projects')}><Plus/>New project</button>}<button onClick={()=>show('create')}><Plus/>Create</button></div>:reg?.create&&view!=='calendar'&&<button className="primary" onClick={()=>newItem(key)}><Plus/>New {labels[key].toLowerCase()}</button>}</div>
 {error&&!modal&&<p role="alert">{error}</p>}
 {view==='dashboard'?<>
 {reg&&<div className="metrics">{metrics.map(([id,label,Icon])=><button className="panel" key={id} onClick={()=>go('tasks',id)}><div className="line"><Icon/><ArrowUpRight size={16}/></div><b>{d.stats[id]??'—'}</b>{label}</button>)}</div>}
 <div className="columns"><section className="panel">
 <div className="line"><h2>Recent tasks</h2>{reg&&<button onClick={()=>go('tasks')}>Schedule <ArrowUpRight/></button>}</div>
 {tasks(list.rows.slice(0,6))}
 {!busy&&!list.total&&<div className="empty"><ClipboardCheck/><h2>{reg?'No tasks in this view':'Task access restricted'}</h2>{actions.includes('tasks')&&<button onClick={()=>newItem('tasks')}>Assign a task to myself</button>}</div>}
 </section><div className="space-y-4">
 {reg&&<section className="panel"><h2>Task completion</h2><button className="ring" style={{background:'conic-gradient(var(--accent) '+progress+'%,var(--line) 0)'}} onClick={()=>go('tasks','done')}><b>{total?progress+'%':'—'}</b></button><p className="text-center">{done} of {total} tasks completed</p></section>}
 <section className="panel"><h2>Quick actions</h2>{actions.map(k=><button className="quick" key={k} onClick={()=>newItem(k)}><Plus/>{labels[k]}</button>)}{!actions.length&&<p>Read access only</p>}</section></div></div>
 </>:view==='calendar'?<><Calendar description="Task deadlines on this page" events={list.rows.filter(r=>r.date_deadline).map(r=>({id:String(r.id),title:r.name,day:r.date_deadline,view:'Tasks'}))} go={(_,t)=>go('tasks','',t)}/>{pagination}</>:<section className="panel">
 <div className="line mb-4"><div className="tools"><Search/><input placeholder="Search this register" value={q} onChange={e=>{search(e.target.value);setPage(0)}}/></div>
 {key==='tasks'&&<div className="tools"><select aria-label="Task filter" value={filter} onChange={e=>{setFilter(e.target.value);setPage(0)}}><option value="">All tasks</option>{metrics.map(([k,l])=><option key={k} value={k}>{l}</option>)}</select><button aria-pressed={!board&&!gantt} onClick={()=>{setBoard(false);setGantt(false)}}>List</button><button aria-pressed={board} onClick={()=>{setBoard(true);setGantt(false)}}>Board</button><button aria-pressed={gantt} onClick={()=>{setGantt(true);setBoard(false)}}>Gantt</button><button onClick={()=>go('calendar')}>Calendar</button></div>}<small>{list.total} records</small></div>
 <div className="line"><small>{project&&!reg?.columns.includes('project_id')?'Company register · all projects':name}</small>
 {key==='punchlist'&&(project?<a href={'/fieldhub/api/snags/report?project='+project}>Project snag report PDF</a>:<small>Select a project for its snag report</small>)}
 <button disabled={busy||!list.rows.length} onClick={exportPage}><Download/>Export page CSV</button></div>
 {gantt?<Gantt rows={list.rows} open={openRecord}/>:board?<div className="board">{Object.entries(states).filter(([id])=>id!=='1_canceled').map(([id,label])=><section key={id}><h2>{label}</h2>{tasks(list.rows.filter(r=>r.state===id))}</section>)}</div>:
 <div className="overflow-auto"><table><thead><tr>{cols.map(c=><th key={c}>{column(c)}</th>)}</tr></thead><tbody>{list.rows.map(r=><tr key={r.id}>{cols.map((c,i)=><td key={c}>{i?display(r[c]):<button onClick={()=>openRecord(r)}>{display(r[c])} <ArrowUpRight/></button>}</td>)}</tr>)}</tbody></table></div>}
 {!busy&&!list.total&&<p className="empty">No matching records</p>}{pagination}</section>}
 </main></div>
 {modal&&<div className="shade"><section className="panel dialog" role="dialog" aria-modal="true"><div className="line"><h2>{modal==='search'?'Find a workspace':modal==='create'?'Create':record?title(key)+' #'+record.id:'New '+labels[modal]}</h2><button aria-label="Close" disabled={saving||readingFiles} onClick={()=>{show('');inspect(undefined);fail('')}}><X/></button></div>
 {modal==='search'?<><input autoFocus placeholder="Search workspaces and projects" value={palette} onChange={e=>find(e.target.value)}/>{routes.filter(r=>r.label.toLowerCase().includes(palette.toLowerCase())).map(r=><button key={r.id} className="quick" onClick={()=>go(r.id)}><r.icon/>{r.label}</button>)}{d.projects.filter(p=>p.name.toLowerCase().includes(palette.toLowerCase())).map(p=><button key={p.id} className="quick" onClick={()=>{setProject(String(p.id));go('dashboard')}}><Building2/>{p.name}</button>)}</>:modal==='create'?actions.map(k=><button className="quick" key={k} onClick={()=>newItem(k)}><Plus/>{labels[k]}</button>):record?cols.map(c=><div key={c} className="py-2"><small>{column(c)}</small>{display(record[c])}</div>):<form onSubmit={submit}>
 {modal!=='projects'&&<label>Name<input name="name" required maxLength={200} autoFocus/></label>}
 {modal!=='projects'&&<label>Project<select required name="project" defaultValue={project}><option value="">Select a project</option>{d.projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
 {modal==='documents'&&<><label>Revision<input name="detail" maxLength={200}/></label><label>Original PDF · up to 25 MB<input name="drawing" type="file" accept=".pdf,application/pdf" required/></label></>}
 {modal==='projects'&&<Contract data={d} busy={readingFiles} reading={setReadingFiles}/>}
 {['risks','punchlist'].includes(modal)&&<label>Priority<select name="priority" defaultValue="Normal">{['Low','Normal','High','Urgent'].map(p=><option key={p}>{p}</option>)}</select></label>}
 {['punchlist','field-notes','inspections'].includes(modal)&&<SnagPhoto/>}
 {projectItems[modal]&&<label>Trade<input name="trade" maxLength={200}/></label>}
 {modal==='inspections'&&<label>Result<select name="outcome"><option value="">Pending</option><option value="pass">Pass</option><option value="fail">Fail</option><option value="recheck">Reinspect</option></select></label>}
 {modal==='selections'&&<><label>Allowance ({d.currency})<input type="number" step=".01" min="0" name="allowance"/></label><label>Selected cost ({d.currency})<input type="number" step=".01" min="0" name="selected_cost"/></label></>}
 {(projectItems[modal]||['updates','punchlist','incidents','ncrs','commissioning'].includes(modal))&&<label>{modal==='updates'?'Weather':'Location'}<input name="detail" maxLength={200}/></label>}
 {(modal==='tasks'||projectItems[modal])&&<label>Planned start<input name="start" type="date"/></label>}
 {(projectItems[modal]||['tasks','rfis','submittals','risks','ncrs','handover','site-instructions'].includes(modal))&&<label>Due date<input name="due" type="date" min={dayKey()}/></label>}
 {!['projects','tasks'].includes(modal)&&<label>Notes<textarea name="notes" maxLength={5000}/></label>}
 {error&&<p role="alert">{error}</p>}<button disabled={saving||readingFiles} className="primary">{saving?'Saving…':!offline.online&&offline.supported.has(modal)?'Save on device':'Save'}</button></form>}
 {record&&reg?.model&&<a className="primary inline-flex items-center gap-2" href={'/odoo/m-'+reg.model+'/'+record.id} target="_blank" rel="noopener">Open this record in Odoo <ArrowUpRight size={16}/></a>}
 {record&&key==='punchlist'&&<>{!!record.has_photo&&<img alt="Snag photo" src={'/web/image/mep.snag/'+record.id+'/photo'}/>}<a className="block my-4" href={'/fieldhub/api/snags/report?snag='+record.id}>Download snag report PDF</a></>}
 {record&&projectItems[key]&&!!record.has_photo&&<img alt="Site evidence" src={'/web/image/mep.project.item/'+record.id+'/photo'}/>}
 {record&&key==='selections'&&<p>Allowance remaining ({d.currency}) {(Number(record.allowance)-Number(record.selected_cost)).toFixed(2)}</p>}
 {record&&!!record.can_stage&&<div className="tools">{['open','review','done'].filter(s=>s!==record.stage).map(s=><button key={s} disabled={saving} onClick={async()=>{
   if(s==='done'&&key==='inspections'&&!record.outcome){fail('Enter the result in Odoo before closing this inspection.');return}
   save(true)
   try{await api('stage/'+key+'/'+record.id,{method:'POST',body:new URLSearchParams({csrf_token:d.csrf,stage:s})});inspect(undefined);show('');reload(n=>n+1)}
   catch(e){fail((e as Error).message)}finally{save(false)}
 }}>{s==='open'?'Reopen':s==='review'?'Send for review':'Mark done'}</button>)}</div>}
 {record&&key==='tasks'&&record.can_complete===true&&<button className="primary" disabled={saving} onClick={()=>finish(record.id)}>Complete task</button>}
 {record&&key==='documents'&&!!record.attachment_name&&<Drawing id={record.id} file={String(record.attachment_name)}/>}
 {record&&error&&<p role="alert">{error}</p>}
 </section></div>}
 </div>
}
createRoot(document.getElementById('fh-app')!).render(<App/>)
