import React,{useEffect,useRef,useState,useCallback} from 'react';
import {api} from '../api';
import {ListUpload} from './ListUpload';

const num=(n:number)=>Number(n.toFixed(3));
const ref=(id:string)=>id.slice(0,8).toUpperCase();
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

function Ticket({order,approve,send,busy}:{order:any;approve:boolean;send:Submit;busy:boolean}){
  const [signature,sign]=useState<Stroke[]>([]),[note,setNote]=useState('');
  const [rows,setRows]=useState<{id:string;quantity:string;checked:boolean}[]>(()=>order.lines.map((l:any)=>({
    id:l.id,quantity:String(num(l.requested-l.received)),checked:l.requested===l.received
  })));
  const active=['Accepted','Partial'].includes(order.state), receive=active && order.canSign;
  const act=(action:string)=>send(order.id+'/'+action,{version:order.version,note,...(receive?{signature,
    quantities:rows.map(r=>({...r,quantity:Number(r.quantity)}))}:{})});
  function edit(i:number,patch:any){setRows(rows.map((r,j)=>i===j?{...r,...patch}:r));sign([]);}
  return <details className="store-box">
    <summary>{ref(order.id)} · {order.destination} · {order.state} · {order.recipient}</summary>
    <p className="my-2">{order.job_ref} · {order.requested_by} · {new Date(order.created_at).toLocaleString()}</p>
    {order.warehouse_name && <p>Warehouse · {order.warehouse_name} · {new Date(order.accepted_at).toLocaleString()}</p>}
    {order.reason && <p>{order.reason}</p>}
    {order.lines.map((l:any,i:number)=><div key={l.id} className="store-row border-t py-3">
      <div className="flex-1 min-w-32"><b>{l.sku} · {l.material}</b><p>{l.received} / {l.requested} {l.unit} received</p></div>
      {receive && l.received<l.requested && <label className="store-row">
        <input aria-label={'Delivered '+l.sku} className="w-24" type="number" step=".001" min="0" max={num(l.requested-l.received)}
          value={rows[i].quantity} onChange={e=>edit(i,{quantity:e.target.value,checked:false})}/>
        <input aria-label={'Confirm '+l.sku} type="checkbox" checked={rows[i].checked} onChange={e=>edit(i,{checked:e.target.checked})}/>
      </label>}
    </div>)}
    {order.receipts.map((r:any)=><details key={r.id} className="border-t py-3">
      <summary>Receipt {ref(r.id)} · {r.signer} · {new Date(r.signed_at).toLocaleString()}</summary>
      {r.quantities.map((q:number,i:number)=><p key={i}>{order.lines[i].material} · {q} {order.lines[i].unit}</p>)}
      <p>{r.note}</p><Signature strokes={r.signature}/>
    </details>)}
    {(receive || (approve && (active || order.state==='Requested'))) &&
      <input className="w-full mb-3" placeholder="Note or reason" value={note} onChange={e=>setNote(e.target.value)}/>}
    {approve && order.state==='Requested' && <div className="store-row">
      <button disabled={busy} className="store-btn" onClick={()=>act('accept')}>Accept &amp; reserve</button>
      <button disabled={busy||!note.trim()} onClick={()=>act('reject')}>Reject with reason</button>
    </div>}
    {approve && active && <button disabled={busy||!note.trim()} onClick={()=>{if(window.confirm('Close the undelivered balance and release reserved stock?'))act('close')}}>Close balance with reason</button>}
    {receive && <>
      <p>Tick each quantity received today. Enter 0 for missing items.</p>
      <Signature strokes={signature} change={sign}/>
      <div className="store-row">
        <button className="store-btn" disabled={busy||!signature.length||rows.some(r=>!r.checked||!r.quantity)}
          onClick={()=>act('receive')}>Sign &amp; confirm delivery</button>
        <button onClick={()=>sign([])}>Clear signature</button>
      </div>
    </>}
  </details>;
}

export function JobOrders({pid,job,changed}:{pid:string;job?:string;changed?:()=>void}){
  const path='/api/projects/'+pid+'/store-orders';
  const [data,setData]=useState<any>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [destination,setDestination]=useState(''),[receiver,setReceiver]=useState(''),[query,setQuery]=useState('');
  const [cart,setCart]=useState<Record<string,string>>({}),[code,setCode]=useState(job||'');
  const [open,setOpen]=useState(false);
  const [picked,setPicked]=useState(false);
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
      if(!action){setCart({});setOpen(false);setQuery('');setPicked(false);}
      await refresh();changed?.();setNotice(ref(result.id)+' · '+(result.state||'Requested'));
    }catch(e:any){setError(e.message);}
    finally{setBusy(false);}
  };
  const lines=Object.entries(cart).filter(([,v])=>Number(v)>0).map(([id,v])=>({id,quantity:Number(v)}));
  return <div className="space-y-3">
    <section className="store-box">
      <div className="store-row">
        <b className="mr-auto">Job orders {data && '· '+data.orders.length}</b>
        <button disabled={busy} onClick={refresh}>Refresh</button>
        <button className="store-btn" disabled={!data||busy} onClick={()=>setOpen(!open)}>{open?'Hide order':'New order'}</button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {open && data && <form className="space-y-3 mt-4" onSubmit={e=>{e.preventDefault();send('',{receiver,destination,job_ref:code,lines})}}>
        <div className="store-row">
          <input required className="flex-1" placeholder="Job reference" value={code} onChange={e=>setCode(e.target.value)}/>
          <input required className="flex-1" placeholder="Site / floor / zone" value={destination} onChange={e=>setDestination(e.target.value)}/>
        </div>
        <select required aria-label="Receiving employee" className="w-full" value={receiver} onChange={e=>setReceiver(e.target.value)}>
          <option value="">Receiving employee</option>
          {data.people.map((w:any)=><option key={w.user_id} value={w.user_id}>{w.name} {w.employee_id}</option>)}
        </select>
        {!data.people.length && <p>Enable mobile access for an employee in this job.</p>}
        <input type="search" className="w-full" placeholder="Search warehouse stock" value={query} onChange={e=>{setQuery(e.target.value);setPicked(false)}}/>
        <button type="button" className="ops-tab" aria-pressed={picked} onClick={()=>setPicked(!picked)}>{picked?'Show catalogue':'Review items · '+lines.length}</button>
        <div className="max-h-72 overflow-auto">
          {!data.items.length && <p>No warehouse stock listed</p>}
          {data.items.filter((i:any)=>picked?Number(cart[i.id])>0:[i.sku,i.material].join(' ').toLowerCase().includes(query.toLowerCase())).map((i:any)=>
            <label key={i.id} className="store-row border-t py-2"><span className="flex-1">{i.material} · {i.sku}<br/>{i.available} {i.unit} available</span>
              <input aria-label={'Request '+i.sku} className="w-24" type="number" min="0" step=".001" placeholder="Qty"
                value={cart[i.id]||''} onChange={e=>setCart({...cart,[i.id]:e.target.value})}/></label>)}
        </div>
        <button className="store-btn" disabled={busy||!lines.length}>Send to warehouse · {lines.length}</button>
      </form>}
    </section>
    {error && <p className="store-box" role="alert">{error}</p>}
    {data?.orders.map((order:any)=><Ticket key={order.id+':'+order.version} order={order} approve={data.warehouse} send={send} busy={busy}/>)}
  </div>;
}

export function Warehouse({projects,selected}:{projects:any[];selected:string}){
  const [book,setBook]=useState<any>(),[tab,setTab]=useState('Stock'),[error,setError]=useState('');
  const [query,setQuery]=useState(''),[job,setJob]=useState(selected),[low,setLow]=useState(false);
  const [item,setItem]=useState(''),[busy,setBusy]=useState(false);
  const version=useRef(0);
  const load=useCallback(async()=>{
    const n=++version.current;
    try{const data=await api.get<any>('/api/warehouse');if(n===version.current){setBook(data);setError('');}}
    catch(e:any){if(n===version.current)setError(e.message);}
  },[]);
  useEffect(()=>{load();const timer=setInterval(()=>{if(!document.hidden)load()},30000);return ()=>clearInterval(timer)},[load]);
  useEffect(()=>setJob(selected),[selected]);
  const active=projects.find(p=>p.id===job);
  const match=(...v:any[])=>v.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const rows=book?.journal.filter((r:any)=>(!job||r.project_id===job)&&match(r.job_ref,r.job,r.code,r.sku,r.material,r.actor_name,r.order_id))||[];
  function exportRows(){
    const cell=(value:any)=>{
      const raw=String(value??'');
      return '"'+(typeof value==='string' && /^\s*[=+@-]/.test(raw)?"'":"")+raw.replace(/"/g,'""')+'"';
    };
    const sheet=[['Posted','Project code','Job','Reference','SKU','Material','Unit','Stock change','Unit cost','Currency','Stock value change','Posted by','Order','Receipt'],
      ...rows.map((r:any)=>[r.posted,r.code,r.job,r.job_ref,r.sku,r.material,r.unit,r.quantity,r.unit_cost,r.currency,
        Number((r.quantity*r.unit_cost).toFixed(2)),r.actor_name,r.order_id,r.receipt_id])];
    const blob=new Blob(['\uFEFF'+sheet.map(line=>line.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download='warehouse-postings.csv';
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  const totals=new Map<string,number>();
  for(const row of rows) if(row.project_id)totals.set(row.currency,(totals.get(row.currency)||0)-row.quantity*row.unit_cost);
  return <div className="space-y-4">
    <div className="ops-tools"><h1>Warehouse</h1><button className="store-btn" onClick={load}>Refresh</button></div>
    {error && <p role="alert">{error}</p>}
    {book && <>
      <div className="store-row">
        {['Stock','Job orders','Postings'].map((name,i)=><button key={name} className="ops-tab" aria-pressed={tab===name}
          onClick={()=>{setTab(name);setQuery('');if(i===2)setJob('')}}>{name} · {[book.items.length,book.queue.length,book.journal.length][i]}</button>)}
      </div>
      {tab==='Stock' && <>
        <ListUpload onDone={load}/>
        <section className="store-box space-y-3">
          <div className="store-row">
            <input type="search" className="flex-1" placeholder="SKU, material or bin" value={query} onChange={e=>setQuery(e.target.value)}/>
            <button className="ops-tab" aria-pressed={low} onClick={()=>setLow(!low)}>Low stock</button>
          </div>
          {item && <form className="store-row" onSubmit={async e=>{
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
          <div className="overflow-auto"><table><thead><tr>{['SKU','Material','Bin','On hand','Reserved','Available','Unit cost',''].map(h=><th key={h}>{h}</th>)}</tr></thead>
          <tbody>{book.items.filter((i:any)=>match(i.sku,i.material,i.storage_location)&&(!low||num(i.current_stock-i.reserved)<=i.min_stock_level)).map((i:any)=>
            <tr key={i.id}><td>{i.sku}</td><td>{i.material}</td><td>{i.storage_location}</td><td>{i.current_stock} {i.unit}</td><td>{i.reserved}</td>
              <td className={num(i.current_stock-i.reserved)<=i.min_stock_level?'text-rose-600 font-bold':''}>{num(i.current_stock-i.reserved)} {i.unit}</td>
              <td>{i.currency} {i.unit_cost}</td><td><button className="underline" onClick={()=>setItem(i.id)}>Receive</button></td></tr>)}</tbody></table></div>
          {!book.items.length && <p>Upload stock to start.</p>}
        </section>
      </>}
      {tab!=='Stock' && <section className="store-box space-y-3">
        <select className="w-full" aria-label="Job" value={job} onChange={e=>setJob(e.target.value)}>
          <option value="">{tab==='Postings'?'All jobs and stock movements':'Select job'}</option>
          {projects.map(p=><option key={p.id} value={p.id}>{p.code} {p.name}</option>)}
        </select>
        {tab==='Job orders' && book.queue.map((o:any)=><button key={o.id} className="text-left block underline"
          onClick={()=>setJob(o.project_id)}>{ref(o.id)} · {o.job} · {o.destination} · {o.state}</button>)}
        {tab==='Postings' && <>
          <input type="search" placeholder="Job, order, SKU or employee" className="w-full" value={query} onChange={e=>setQuery(e.target.value)}/>
          <button className="store-btn" disabled={!rows.length} onClick={exportRows}>Export postings</button>
          {Array.from(totals,([currency,total])=><b className="block" key={currency}>Issued · {currency} {total.toFixed(2)}</b>)}
          <div className="overflow-auto"><table><thead><tr>{['Date','Job','Reference','Material','Quantity','Unit cost','Value','Employee','Order'].map(h=><th key={h}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r:any)=><tr key={r.id}><td>{new Date(r.posted).toLocaleString()}</td><td>{r.job||'Warehouse'}</td>
              <td>{r.job_ref}</td><td>{r.sku} · {r.material}</td><td>{r.quantity} {r.unit}</td><td>{r.unit_cost}</td>
              <td>{r.currency} {(r.quantity*r.unit_cost).toFixed(2)}</td><td>{r.actor_name}</td><td>{r.order_id &&
                <button className="underline" onClick={()=>{setJob(r.project_id);setTab('Job orders')}}>{ref(r.order_id)}</button>}</td></tr>)}</tbody>
          </table></div>
        </>}
      </section>}
      {tab==='Job orders' && active && <JobOrders key={job} pid={job} job={active.code||active.name} changed={load}/>}
    </>}
  </div>;
}
