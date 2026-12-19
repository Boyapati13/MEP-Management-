import {MaterialReturns} from './MaterialReturns';
import {exportFormalDocumentPdf} from '../utils/printDocument';
import {exportSheet,stockSheet} from '../utils/sheets';
import {stockGap} from '../workPriorities';
import React,{useEffect,useRef,useState,useCallback} from 'react';
import {api} from '../api';
import {ListUpload} from './ListUpload';

const num=(n:number)=>Number(n.toFixed(3));
const ref=(id:string)=>id.startsWith('WH-')?id:id.slice(0,8).toUpperCase();
type Stroke=number[][];
type Submit=(action:string,data:any)=>Promise<void>;
function Signature({strokes,change}:{strokes:Stroke[];change?:(value:Stroke[])=>void}){
  const drawing=useRef(false);
  function point(e:React.PointerEvent<SVGSVGElement>){
    const box=e.currentTarget.getBoundingClientRect();
    const scale=(offset:number,width:number,limit:number)=>Math.round(Math.max(0,Math.min(1,offset/width))*limit);
    return [scale(e.clientX-box.left,box.width,1000),scale(e.clientY-box.top,box.height,320)];
  }
  return <svg className="signature" viewBox="0 0 1000 320" aria-label="Delivery signature"
    onPointerDown={e=>{if(!change||!e.isPrimary)return;drawing.current=true;e.currentTarget.setPointerCapture(e.pointerId);change([...strokes,[point(e)]]);}}
    onPointerMove={e=>{if(change&&drawing.current&&e.isPrimary&&strokes.length)change([...strokes.slice(0,-1),[...strokes[strokes.length-1],point(e)]]);}}
    onPointerUp={()=>drawing.current=false} onPointerCancel={()=>drawing.current=false}>
    {strokes.map((line,i)=><polyline key={i} points={line.map(p=>p.join(',')).join(' ')} stroke="#172c44" strokeWidth="5" strokeLinecap="round" fill="none"/>)}
  </svg>;
}

type Selection={order:string;receipt?:string};
const awaiting=(o:any)=>o.state==='Accepted'||o.state==='Partial';
const pending=(o:any)=>o.state==='Requested'||awaiting(o);
function Ticket({order,approve,send,busy,target}:{order:any;approve:boolean;send:Submit;busy:boolean;target?:Selection}){
  const [signature,sign]=useState<Stroke[]>([]),[note,setNote]=useState('');
  const [rows,setRows]=useState<{id:string;quantity:string;checked:boolean}[]>(()=>order.lines.map((l:any)=>({
    id:l.id,quantity:String(num(l.requested-l.received)),checked:l.requested===l.received
  })));
  const active=awaiting(order), receive=active && order.canSign;
  const remaining=order.lines.map((l:any)=>num(l.requested-l.received));
  const invalid=rows.map((r,i)=>{
    const qty=Number(r.quantity);
    return !r.quantity.trim()||!Number.isFinite(qty)||qty<0||qty>remaining[i]||num(qty)!==qty;
  });
  const ready=rows.every((r,i)=>r.checked&&!invalid[i]) && rows.some(r=>Number(r.quantity)>0);
  const partial=rows.some((r,i)=>Number(r.quantity)<remaining[i]);
  const signed=signature.some(line=>line.length>=3&&line.some(p=>Math.hypot(p[0]-line[0][0],p[1]-line[0][1])>10));
  const ticket=useRef<HTMLDetailsElement>(null);
  useEffect(()=>{
    if(!target||!ticket.current)return;
    const element=ticket.current;
    element.open=true;
    const receipt=Array.from(element.querySelectorAll('details')).find(r=>r.dataset.receipt===target.receipt);
    if(receipt)receipt.open=true;
    (receipt||element).scrollIntoView({block:'start'});
  },[target,order.version]);
  const act=(action:string)=>send(order.id+'/'+action,{version:order.version,note,...(receive?{signature,
    quantities:rows.map(r=>({...r,quantity:Number(r.quantity)}))}:{})});
  function edit(i:number,patch:any){setRows(rows.map((r,j)=>i===j?{...r,...patch}:r));sign([]);}
  return <details ref={ticket} className="store-box store-ticket">
    <summary><span className="store-state" data-state={order.state}>{order.state}</span> {ref(order.id)} · {order.destination} · {order.recipient}</summary>
    <p className="my-2">{order.job_ref} · {order.requested_by} · {new Date(order.created_at).toLocaleString()}</p>
    {order.warehouse_name && <p>Warehouse · {order.warehouse_name} · {new Date(order.accepted_at).toLocaleString()}</p>}
    {order.reason && <p>{order.reason}</p>}
    {order.lines.map((l:any,i:number)=><div key={l.id} className="store-row border-t py-3">
      <div className="flex-1 min-w-32"><b>{l.sku} · {l.material}</b>
        <p>{l.received} / {l.requested} {l.unit} received</p>
        {active && <p>{remaining[i]} {l.unit} outstanding</p>}
      </div>
      {receive && remaining[i]>0 && <div>
        <div className="store-row">
          <input aria-label={'Delivered '+l.sku} aria-invalid={invalid[i]} className="w-24" type="number" step=".001" min="0" max={remaining[i]}
            inputMode="decimal" value={rows[i].quantity} onChange={e=>edit(i,{quantity:e.target.value,checked:false})}/>
          <label className="store-row min-h-11 cursor-pointer">
            <input aria-label={'Confirm '+l.sku} type="checkbox" disabled={invalid[i]} checked={rows[i].checked} onChange={e=>edit(i,{checked:e.target.checked})}/>
            Checked
          </label>
        </div>
        {invalid[i] ? <p role="alert">Enter 0–{remaining[i]} {l.unit}, up to three decimals.</p> :
          Number(rows[i].quantity)<remaining[i] && <p>{num(remaining[i]-Number(rows[i].quantity))} {l.unit} left after signing</p>}
      </div>}
    </div>)}
    {order.receipts.map((r:any)=><details key={r.id} data-receipt={r.id} className="border-t py-3">
      <summary>Receipt {ref(r.id)} · {r.signer} · {new Date(r.signed_at).toLocaleString()}</summary>
      {r.quantities.map((q:number,i:number)=><p key={i}>{order.lines[i].material} · {q} {order.lines[i].unit}</p>)}
      <p>{r.note}</p><Signature strokes={r.signature}/>
      <button className="store-btn" onClick={()=>exportFormalDocumentPdf({
        documentType:'Signed delivery',referenceCode:r.id,projectCode:order.job_ref+' · '+ref(order.id),title:order.destination,
        issueDate:new Date(r.signed_at).toLocaleString(),notes:r.note,
        metadata:[{label:'Order',value:order.id},{label:'Requested by',value:order.requested_by},{label:'Warehouse',value:order.warehouse_name}],
        columns:[{key:'sku',label:'SKU'},{key:'material',label:'Material'},{key:'unit',label:'Unit'},{key:'requested',label:'Ordered'},{key:'delivered',label:'This delivery'}],
        rows:order.lines.map((l:any,i:number)=>({...l,delivered:r.quantities[i]})),
        signatures:[{role:'Received by',party:r.signer,name:r.signer,date:new Date(r.signed_at).toLocaleDateString(),strokes:r.signature}]
      })}>Receipt PDF</button>
    </details>)}
    {(receive || (approve && (active || order.state==='Requested'))) &&
      <input className="w-full mb-3" placeholder="Note or reason" value={note} onChange={e=>setNote(e.target.value)}/>}
    {approve && order.state==='Requested' && <div className="store-row">
      <button disabled={busy} className="store-btn" onClick={()=>act('accept')}>Accept &amp; reserve</button>
      <button disabled={busy||!note.trim()} onClick={()=>act('reject')}>Reject with reason</button>
    </div>}
    {approve && active && <button disabled={busy||!note.trim()} onClick={()=>{if(window.confirm('Close the undelivered balance and release reserved stock?'))act('close')}}>Close balance with reason</button>}
    {receive && <>
      {!ready && <p role="status">{rows.every(r=>r.checked)?'Enter a positive quantity on at least one line.':'Check each quantity. Enter 0 for missing items.'}</p>}
      {ready && <><b>{partial?'Partial delivery':'Full delivery'} · Sign below</b>
      <Signature strokes={signature} change={sign}/>
      {!!signature.length && !signed && <p role="status">Draw a longer signature.</p>}
      <div className="store-row">
        <button className="store-btn" disabled={busy||!signed}
          onClick={()=>act('receive')}>Sign &amp; confirm delivery</button>
        <button onClick={()=>sign([])}>Clear signature</button>
      </div></>}
    </>}
  </details>;
}

export function JobOrders({pid,job,changed,target,clearTarget,initial}:{initial?:string;pid:string;job?:string;changed?:()=>void;target?:Selection;clearTarget?:()=>void}){
  const path='/api/projects/'+pid+'/store-orders';
  const [data,setData]=useState<any>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [destination,setDestination]=useState(''),[receiver,setReceiver]=useState(''),[query,setQuery]=useState('');
  const [cart,setCart]=useState<Record<string,string>>(initial?{[initial]:'1'}:{}),[code,setCode]=useState<string|undefined>(job);
  const [view,setView]=useState('Open'),[term,setTerm]=useState('');
  const [more,setMore]=useState(false);
  const [open,setOpen]=useState(!!initial);
  const [picked,setPicked]=useState(!!initial);
  const seq=useRef(0);
  const refresh=useCallback(async()=>{
    const n=++seq.current;
    try{const response=await api.get<any>(path);if(n===seq.current){setData(response);setError('');}}
    catch(e:any){if(n===seq.current)setError(e.message);}
  },[path]);
  useEffect(()=>{
    refresh();
    const timer=setInterval(()=>{if(!document.hidden)refresh()},30000);
    return ()=>clearInterval(timer);
  },[refresh]);
  const send:Submit=async(action,body)=>{
    if(busy)return;
    setBusy(true);setError('');setNotice('');
    try{
      const result=await api.post<any>(path+(action?'/'+action:''),body);
      if(!action){setCart({});setOpen(false);setQuery('');setPicked(false);setView('Open');setTerm('');clearTarget?.();}
      await refresh();changed?.();setNotice(ref(result.id)+' · '+(result.state||'Requested'));
    }catch(e:any){setError(e.message);}
    finally{setBusy(false);}
  };
  const lines=Object.entries(cart).filter(([,v])=>Number(v)>0).map(([id,v])=>({id,quantity:Number(v)}));
  const orders:any[]=data?.orders||[];
  const filters:Record<string,(o:any)=>boolean>={
    Open:pending,
    ...(data?.warehouse?{'To accept':(o:any)=>o.state==='Requested'}:{'To sign':(o:any)=>o.canSign&&awaiting(o)}),
    Partial:(o:any)=>o.state==='Partial',
    History:(o:any)=>!pending(o)
  };
  const priority=(o:any)=>((data?.warehouse&&o.state==='Requested')||(o.canSign&&awaiting(o)))?0:1;
  const matches=orders.filter(o=>target?o.id===target.order:
    (filters[view]||pending)(o)&&[o.id,o.destination,o.recipient,o.job_ref,o.requested_by,...o.lines.map((l:any)=>l.sku+' '+l.material)].join(' ').toLowerCase().includes(term.trim().toLowerCase()))
    .sort((a,b)=>priority(a)-priority(b));
  const limit=data?.warehouse?15:3;
  const recipient=receiver||(data?.people.length===1?data.people[0].user_id:'');
  const jobRef=code??data?.job??'';
  const unavailable=data && lines.some(l=>l.quantity>(data.items.find((i:any)=>i.id===l.id)?.available??0));
  const catalogue=(data?.items||[]).filter((i:any)=>picked?Number(cart[i.id])>0:
    [i.sku,i.material,i.storage_location].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="space-y-3">
    <section className="store-box">
      <div className="store-row">
        <b className="mr-auto">Job orders {data && '· '+orders.filter(pending).length+' open'}</b>
        <button disabled={busy} onClick={refresh}>Refresh</button>
        <button className="store-btn" disabled={!data||busy} onClick={()=>setOpen(!open)}>{open?'Hide order':'New order'}</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {data && !open && !target && orders.length>0 && <div className="store-row mt-3">
        {Object.keys(filters).filter(label=>label==='Open'||label==='History'||label===view||orders.some(filters[label])).map(label=>
          <button key={label} className="ops-tab" aria-pressed={view===label} onClick={()=>{setView(label);setMore(false);}}>
            {label} · {orders.filter(filters[label]).length}
          </button>)}
        <input type="search" aria-label="Find order" placeholder="Order, employee, SKU or location" className="flex-1 basis-52"
          value={term} onChange={e=>{setTerm(e.target.value);setMore(false)}}/>
      </div>}
      {target && <button className="ops-tab mt-3" onClick={clearTarget}>All job orders</button>}
      {open && data && <form className="space-y-3 mt-4" onSubmit={e=>{e.preventDefault();send('',{receiver:recipient,destination,job_ref:jobRef,lines})}}>
        <div className="store-row">
          <input required className="w-full" aria-label="Job reference" placeholder="Job reference" value={jobRef} onChange={e=>setCode(e.target.value)}/>
          <input required className="w-full" aria-label="Delivery location" placeholder="Site / floor / zone" value={destination} onChange={e=>setDestination(e.target.value)}/>
        </div>
        <select required aria-label="Receiving employee" className="w-full" value={recipient} onChange={e=>setReceiver(e.target.value)}>
          <option value="">Receiving employee</option>
          {data.people.map((w:any)=><option key={w.user_id} value={w.user_id}>{w.name} {w.employee_id}</option>)}
        </select>
        {!data.people.length && <p>Enable mobile access for an employee in this job.</p>}
        <input type="search" className="w-full" placeholder="Search warehouse stock" value={query} onChange={e=>{setQuery(e.target.value);setPicked(false)}}/>
        <button type="button" className="ops-tab" aria-pressed={picked} onClick={()=>setPicked(!picked)}>{picked?'Show catalogue':'Review items · '+lines.length}</button>
        <div className="max-h-72 overflow-auto">
          {!catalogue.length && <p>{data.items.length?'No matching materials':'No warehouse stock listed'}</p>}
          {catalogue.map((i:any)=>
            <label key={i.id} className="store-row border-t py-2"><span className="flex-1">{i.material} · {i.sku}<br/>{i.available} {i.unit} available</span>
              <input aria-label={'Request '+i.sku} className="w-24" type="number" min="0" step=".001" placeholder="Qty"
                value={cart[i.id]||''} onChange={e=>setCart({...cart,[i.id]:e.target.value})}/></label>)}
        </div>
        {unavailable && <p role="status">Some quantities exceed available stock. The warehouse must restock before acceptance.</p>}
        <p>FieldHub assigns a transfer number when you submit. Acceptance reserves stock. Signing moves delivered quantities into project inventory.</p>
        <button className="store-btn" disabled={busy||!lines.length||!data.people.length}>{data.warehouse?'Create transfer':'Send to warehouse'} · {lines.length}</button>
      </form>}
    </section>
    {error && <p className="store-box" role="alert">{error}</p>}
    {data && !open && !matches.length && (orders.length>0||target) && <p className="store-box">{target?'Order unavailable':'No matching orders'}</p>}
    {matches.slice(0,more?undefined:limit).map(order=><Ticket key={order.id+':'+order.version} target={target} order={order} approve={data.warehouse} send={send} busy={busy}/>)}
    {matches.length>limit && <button className="ops-tab" onClick={()=>setMore(!more)}>{more?'Show fewer':'Show all '+matches.length}</button>}
  </div>;
}

function RestockPanel({book,send,busy,query}:{book:any;send:(path:string,body:any)=>Promise<void>;busy:boolean;query:string}){
  const [history,setHistory]=useState(false);
  const items=book.restocks.filter((r:any)=>history!==['Requested','Approved'].includes(r.state) &&
    [r.sku,r.material,r.requested_by,...r.quotes.map((q:any)=>q.supplier)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="store-row">{['Open','History'].map((name,i)=><button key={name} className="ops-tab" aria-pressed={history===!!i} onClick={()=>setHistory(!!i)}>{name}</button>)}</div>
    {!items.length&&<p>No matching requests</p>}
    {items.map((r:any)=>{
      const action=(name:string,data:any={})=>send('restocks/'+r.id+'/'+name,{version:r.version,...data});
      const due=num(r.quantity-r.received);
      const late=r.state==='Requested' && Date.now()-Date.parse(r.created)>=86400000;
      return <details className="store-box" key={r.id}>
        <summary className="cursor-pointer">{r.sku} · {r.material} · {r.received}/{r.quantity} {r.unit} · <b>{r.state}</b> {late&&<strong className="text-amber-700">Review overdue</strong>}</summary>
        <p className="py-2">{ref(r.id)} · {r.requested_by} · {new Date(r.created).toLocaleDateString()} {r.approved_by&&' · Approved by '+r.approved_by}</p>
        {[...r.quotes].sort((a,b)=>a.price-b.price).map((q,i)=><div className="store-row py-2" key={q.id}>
          <b>{q.supplier}</b><span>{r.currency} {q.price}/{r.unit} · {r.currency} {(q.price*r.quantity).toFixed(2)}</span>
          {i===0&&r.quotes.length>1&&<span>Lowest</span>}
          {r.chosen===q.id?<b>Selected</b>:r.state==='Requested'&&book.canApprove&&<button className="store-btn" disabled={busy} onClick={()=>{
            if(confirm('Approve '+q.supplier+' for '+r.currency+' '+(q.price*r.quantity).toFixed(2)+'?'))action('approve',{quote:q.id});
          }}>Approve</button>}
        </div>)}
        {r.state==='Requested'&&<form key={r.version} className="store-row py-2" onSubmit={e=>{
          e.preventDefault();const f=new FormData(e.currentTarget);action('quote',{supplier:f.get('supplier'),price:Number(f.get('price'))});
        }}>
          <input required name="supplier" placeholder="Supplier" maxLength={200}/>
          <input required name="price" type="number" step=".001" min=".001" placeholder={r.currency+' per '+r.unit}/>
          <button disabled={busy} className="store-btn">Add quote</button>
        </form>}
        {r.state==='Approved'&&<form key={r.version} className="store-row py-2" onSubmit={e=>{
          e.preventDefault();const f=new FormData(e.currentTarget);action('receive',{reference:f.get('reference'),quantity:Number(f.get('quantity'))});
        }}>
          <input name="reference" required placeholder="Delivery reference" maxLength={200}/>
          <input name="quantity" aria-label="Received quantity" type="number" min=".001" step=".001" max={due} defaultValue={due} required/>
          <button disabled={busy} className="store-btn">Receive stock</button>
        </form>}
        {book.journal.filter((j:any)=>!j.project_id&&j.receipt_id===r.id).map((j:any)=><p key={j.id}>{j.job_ref} · {j.quantity} {r.unit} · {j.actor_name} · {new Date(j.posted).toLocaleString()}</p>)}
        {!history&&!r.received&&(r.state==='Requested'||book.canApprove)&&<button disabled={busy} className="underline" onClick={()=>{if(confirm('Cancel request for '+r.material+'?'))action('cancel')}}>Cancel request</button>}
      </details>
    })}
  </>;
}

export function Warehouse({projects,selected}:{projects:any[];selected:string}){
  const [book,setBook]=useState<any>(),[tab,setTab]=useState('Stock'),[error,setError]=useState('');
  const [query,setQuery]=useState(''),[job,setJob]=useState(selected),[low,setLow]=useState(false);
  const [item,setItem]=useState(''),[busy,setBusy]=useState(false);
  const [target,setTarget]=useState<Selection>();
  const [transfer,setTransfer]=useState('');
  function showOrder(row:any){
    setTransfer('');setJob(row.project_id);setTab('Job orders');setQuery('');
    setTarget({order:row.order_id||row.id,receipt:row.receipt_id?.startsWith("RTN-")?undefined:row.receipt_id});
  }
  const version=useRef(0);
  const load=useCallback(async()=>{
    const n=++version.current;
    try{const data=await api.get<any>('/api/warehouse');if(n===version.current){setBook(data);setError('');}}
    catch(e:any){if(n===version.current)setError(e.message);}
  },[]);
  useEffect(()=>{load();const timer=setInterval(()=>{if(!document.hidden)load()},30000);return ()=>clearInterval(timer)},[load]);
  useEffect(()=>{setJob(selected);setTarget(undefined)},[selected]);
  const active=projects.find(p=>p.id===job);
  const match=(...v:any[])=>v.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const rows=book?.journal.filter((r:any)=>(!job||r.project_id===job)&&match(r.job_ref,r.job,r.code,r.sku,r.material,r.actor_name,r.order_id))||[];
  const stock=(book?.items||[]).filter((i:any)=>match(i.sku,i.material,i.storage_location,i.category))
    .map((i:any)=>({...i,...stockGap(i)}));
  const shortages=stock.filter((i:any)=>i.shortfall>0);
  const visibleStock=low?shortages:stock;
  const [notice,setNotice]=useState(''),[moving,setMoving]=useState('');
  const pendingStock=(book?.restocks||[]).filter((r:any)=>['Requested','Approved'].includes(r.state));
  const pendingIds=new Set(pendingStock.map((r:any)=>r.item_id));
  const needed=shortages.filter((i:any)=>!pendingIds.has(i.id)).slice(0,500);
  async function submit(path:string,body:any){
    setBusy(true);setNotice('');setError('');
    try{
      const result=await api.post<any>('/api/warehouse/'+path,body);
      setMoving('');
      if(path==='restocks'){setTab('Replenishment');setQuery('');setNotice(result.count+' requests created')}
      else setNotice(result.state||'Bin updated');
      await load();
    }catch(err:any){setError(err.message)}finally{setBusy(false)}
  }
  async function scan(){
    try{
      const Scanner=(window as any).BarcodeDetector;
      const detector=new Scanner();
      const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'}});
      const dialog=document.createElement('dialog'),video=document.createElement('video'),stop=document.createElement('button');
      const finish=()=>{stream.getTracks().forEach(t=>t.stop());dialog.remove()};
      try{
        video.srcObject=stream;video.playsInline=true;video.muted=true;video.style.width='min(85vw,540px)';
        stop.textContent='Close scanner';stop.className='store-btn';stop.onclick=()=>dialog.close();
        dialog.append(video,stop);document.body.append(dialog);dialog.showModal();await video.play();
        while(dialog.open){
          const [code]=await detector.detect(video);
          if(code?.rawValue&&dialog.open){setQuery(code.rawValue);setLow(false);dialog.close();break}
          await new Promise(resolve=>setTimeout(resolve,200));
        }
      }finally{finish()}
    }catch{setError('Camera unavailable. Enter or scan the SKU in search.')}
  }
  function download(sheet:any[][],filename:string){
    const cell=(value:any)=>{
      const raw=String(value??'');
      return '"'+(typeof value==='string' && /^\s*[=+@-]/.test(raw)?"'":"")+raw.replace(/"/g,'""')+'"';
    };

    const blob=new Blob(['\uFEFF'+sheet.map(line=>line.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=filename;
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  function exportRows(excel=false){
    const sheet=[['Posted','Project code','Job','Reference','SKU','Material','Unit','Stock change','Unit cost','Currency','Stock value change','Posted by','Order','Receipt'],
      ...rows.map((r:any)=>[r.posted,r.code,r.job,r.job_ref,r.sku,r.material,r.unit,r.quantity,r.unit_cost,r.currency,
        Number((r.quantity*r.unit_cost).toFixed(2)),r.actor_name,r.order_id,r.receipt_id])];
    if(excel)exportSheet(sheet,'warehouse-postings').catch(e=>setError(e.message));else download(sheet,'warehouse-postings.csv');
  }
  function exportShortages(){
    download([['SKU','Material','Bin','Unit','On hand','Reserved','Available','Minimum','Shortfall','Unit cost','Currency','Estimated cost'],
      ...shortages.map((i:any)=>[i.sku,i.material,i.storage_location,i.unit,i.current_stock,i.reserved,i.available,i.min_stock_level,i.shortfall,i.unit_cost,i.currency,i.estimate])
    ],'warehouse-shortages.csv');
  }
  const totals=new Map<string,number>();
  for(const row of rows) if(row.project_id)totals.set(row.currency,(totals.get(row.currency)||0)-row.quantity*row.unit_cost);
  return <div className="space-y-4">
    <div className="ops-tools"><h1>Warehouse</h1><button className="store-btn" onClick={load}>Refresh</button></div>
    {error && <p role="alert">{error}</p>}
    {book && <>
      {book.reconciliation?.issues.length>0 ? <p role="alert">Check signed deliveries and stock before processing orders. {book.reconciliation.issues.join(", ")}</p>
        : book.reconciliation?.differences>0 && <div role="alert">
          {book.reconciliation.differences} reservation records differ from signed deliveries.
          <button className="ops-tab" disabled={busy} onClick={async()=>{
            setBusy(true);
            try {await api.post('/api/warehouse/reconcile',{});await load()}
            catch(e:any){setError(e.message)} finally{setBusy(false)}
          }}>Rebuild reservations</button>
        </div>}
      <div className="store-row">
        {['Stock','Job orders','Postings','Replenishment'].map((name,i)=><button key={name} className="ops-tab" aria-pressed={tab===name}
          onClick={()=>{setTransfer('');setNotice('');setTab(name);setTarget(undefined);setQuery('');if(i===2)setJob('');else if(i===1)setJob(selected)}}>{name} · {[book.items.length,book.queue.length,book.journal.length,pendingStock.length][i]}</button>)}
        <button className="ops-tab" aria-pressed={tab==='Returns'} onClick={()=>{setTab('Returns');setTarget(undefined);setTransfer('');setNotice('')}}>Returns</button>
      </div>
      {tab==='Returns'&&<MaterialReturns changed={load}/>}
      {notice&&<p role="status">{notice}</p>}
      {tab==='Replenishment'&&<>
        <input aria-label="Search requests" placeholder="Material, SKU or supplier" className="w-full" value={query} onChange={e=>setQuery(e.target.value)}/>
        <RestockPanel book={book} busy={busy} query={query} send={submit}/>
      </>}
      {tab==='Stock' && <>
        <ListUpload onDone={load}/>
        <div className="store-row">
          {Array.from({length:Math.max(1,Math.ceil(book.items.length/2000))},(_,i)=>
            <React.Fragment key={i}>
              <b>{book.items.length?'Export stock':'Stock template'} {book.items.length>2000?'· Part '+(i+1):''}</b>
              {['Excel','CSV'].map(format=><button key={format} className="ops-tab" onClick={()=>exportSheet(stockSheet(book.items.slice(i*2000,i*2000+2000)),'warehouse-stock-'+(i+1),format==='Excel').catch(e=>setError(e.message))}>{format}</button>)}
            </React.Fragment>)}
        </div>
        <section className="store-box space-y-3">
          <div className="store-row">
            <input type="search" className="flex-1" placeholder="SKU, material or bin" aria-label="Scan or enter SKU" value={query} onChange={e=>setQuery(e.target.value)}/>
            {'BarcodeDetector' in window&&<button className="store-btn" onClick={scan}>Scan</button>}
            <button className="ops-tab" aria-pressed={low} onClick={()=>setLow(!low)}>Below minimum · {shortages.length}</button>
            <button className="ops-tab" disabled={!visibleStock.length} onClick={()=>exportFormalDocumentPdf({
              documentType:'Warehouse',title:low?'Shortages':'Stock',referenceCode:new Date().toLocaleDateString(),
              columns:[{key:'sku',label:'SKU'},{key:'material',label:'Material'},{key:'unit',label:'Unit'},{key:'storage_location',label:'Bin'},
                {key:'current_stock',label:'Stock'},{key:'reserved',label:'Reserved'},{key:'available',label:'Available'},{key:'shortfall',label:'Short'}],
              rows:visibleStock,signatures:[]})}>PDF</button>
            <button className="store-btn" disabled={!shortages.length} onClick={exportShortages}>Export shortages</button>
          </div>
          {low&&needed.length>0&&<button className="store-btn" disabled={busy} onClick={()=>{
            if(confirm('Request replenishment for '+needed.length+' matching materials?'))submit('restocks',{ids:needed.map((i:any)=>i.id)})
          }}>Request stock · {needed.length}</button>}
          {moving&&<form key={moving} className="store-row" onSubmit={e=>{
            e.preventDefault();const record=stock.find((i:any)=>i.id===moving);
            if(record)submit('move',{id:moving,previous:record.storage_location||'',destination:new FormData(e.currentTarget).get('bin')});
          }}>
            <b>Move all · {book.items.find((i:any)=>i.id===moving)?.sku}</b>
            <input name="bin" required placeholder="Destination bin" maxLength={200}/>
            <button disabled={busy} className="store-btn">Move stock</button><button type="button" onClick={()=>setMoving('')}>Cancel</button>
          </form>}
          {item && <form key={item} className="store-row" onSubmit={async e=>{
            e.preventDefault();const data=new FormData(e.currentTarget);setBusy(true);
            try{await api.post('/api/warehouse/receive',{id:item,quantity:Number(data.get('quantity')),reference:data.get('reference')});setItem('');await load();}
            catch(err:any){setError(err.message)}finally{setBusy(false)}
          }}>
            <b>{book.items.find((i:any)=>i.id===item)?.material}</b>
            <input name="reference" required placeholder="Delivery reference"/>
            <input name="quantity" required type="number" step=".001" min=".001" placeholder="Quantity"/>
            <button disabled={busy} className="store-btn">Receive stock</button>
            <button type="button" onClick={()=>setItem('')}>Cancel</button>
          </form>}
          <div className="overflow-auto"><table><thead><tr>{['SKU','Material','Bin','On hand','Reserved','Available','Minimum','Shortfall','Unit cost',''].map(h=><th key={h}>{h}</th>)}</tr></thead>
          <tbody>{visibleStock.map((i:any)=>
            <tr key={i.id}><td>{i.sku}</td><td>{i.material}</td><td><button className="underline" onClick={()=>{setMoving(i.id);setItem('')}}>{i.storage_location||'Set bin'}</button></td><td>{i.current_stock} {i.unit}</td><td>{i.reserved}</td>
              <td>{i.available} {i.unit}</td><td>{i.min_stock_level} {i.unit}</td>
              <td className={i.shortfall?'text-rose-600 font-bold':''}>{i.shortfall?i.shortfall+' '+i.unit:'—'}</td>
              <td>{i.currency} {i.unit_cost}</td><td><button className="store-btn" disabled={i.available<=0} onClick={()=>{setTransfer(i.id);setJob('');setTarget(undefined);setQuery('');setTab('Job orders')}}>Assign to project</button> {pendingIds.has(i.id)?<button className="underline" onClick={()=>{setQuery(i.sku);setTab('Replenishment')}}>View request</button>:<button className="underline" onClick={()=>{setMoving('');setItem(i.id)}}>Receive</button>}</td></tr>)}</tbody></table></div>
          {!visibleStock.length && <p>{!book.items.length?'Upload stock to start.':low?'No matching shortages':'No matching materials'}</p>}
        </section>
      </>}
      {tab==='Stock'&&book.moves.length>0&&<details className="store-box"><summary>Recent bin moves</summary>{book.moves.map((m:any)=><p key={m.id}>{m.sku} · {m.previous||'—'} → {m.destination} · {m.name} · {new Date(m.posted).toLocaleString()}</p>)}</details>}
      {(tab==='Job orders'||tab==='Postings') && <section className="store-box space-y-3">
        {transfer&&<p>Transfer {book.items.find((i:any)=>i.id===transfer)?.sku} · Choose the receiving project and confirm the quantity.</p>}
        <select className="w-full" aria-label="Job" value={job} onChange={e=>{setJob(e.target.value);setTarget(undefined);setQuery('')}}>
          <option value="">{tab==='Postings'?'All jobs and stock movements':transfer?'Select receiving project':'All jobs · open orders'}</option>
          {projects.map(p=><option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
        </select>
        {tab==='Job orders' && !job && !transfer && <>
          <input type="search" aria-label="Find across jobs" className="w-full" placeholder="Job, order, employee or location" value={query} onChange={e=>setQuery(e.target.value)}/>
          {book.queue.filter((o:any)=>match(o.id,o.job,o.code,o.destination,o.recipient,o.job_ref,o.state)).map((o:any)=>
            <button key={o.id} className="store-queue" onClick={()=>showOrder(o)}>
              <span className="store-state" data-state={o.state}>{o.state}</span> {ref(o.id)} · {o.job} · {o.destination} · {o.recipient}
            </button>)}
          {!book.queue.length && <p>No open orders</p>}
        </>}
        {tab==='Postings' && <>
          <input type="search" placeholder="Job, order, SKU or employee" className="w-full" value={query} onChange={e=>setQuery(e.target.value)}/>
          <button className="store-btn" disabled={!rows.length} onClick={()=>exportRows()}>Export postings</button>
          <button className="ops-tab" disabled={!rows.length} onClick={()=>exportRows(true)}>Excel</button>
          {Array.from(totals,([currency,total])=><b className="block" key={currency}>Issued · {currency} {total.toFixed(2)}</b>)}
          <div className="overflow-auto"><table><thead><tr>{['Date','Job','Reference','Material','Quantity','Unit cost','Value','Employee','Order'].map(h=><th key={h}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r:any)=><tr key={r.id}><td>{new Date(r.posted).toLocaleString()}</td><td>{r.job||'Warehouse'}</td>
              <td>{r.job_ref}</td><td>{r.sku} · {r.material}</td><td>{r.quantity} {r.unit}</td><td>{r.unit_cost}</td>
              <td>{r.currency} {(r.quantity*r.unit_cost).toFixed(2)}</td><td>{r.actor_name}</td><td>{r.order_id &&
                <button className="underline" aria-label={'View receipt '+ref(r.receipt_id)+' for '+ref(r.order_id)} onClick={()=>showOrder(r)}>{ref(r.order_id)} / {ref(r.receipt_id)}</button>}</td></tr>)}</tbody>
          </table></div>
        </>}
      </section>}
      {tab==='Job orders' && active && <JobOrders key={job} initial={transfer} pid={job} job={active.code||active.name} changed={()=>{setTransfer('');load()}} target={target} clearTarget={()=>setTarget(undefined)}/>}
    </>}
  </div>;
}
