import React,{useEffect,useState} from 'react';
import {api} from '../api';
import {exportSheet} from '../utils/sheets';

function values(form:HTMLFormElement){return Object.fromEntries(new FormData(form).entries())}
const decimal=(n:number)=>(n/100).toFixed(2);
const blank={supplier:'',number:'',due:'',net:'',vat:'',po:''};
export function Accounts({project}:{project:string}){
  const url='/api/projects/'+project+'/accounts';
  const [book,setBook]=useState<any>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [bill,setBill]=useState(blank),[filter,setFilter]=useState('Open');
  const [note,setNote]=useState('');
  const load=()=>api.get<any>(url).then(setBook);
  useEffect(()=>{load().catch(e=>setError(e.message))},[url]);
  async function save(action:string,data:object){
    setError('');setBusy(true);setNote('');
    try{
      await api.post(url,{...data,currency:book.currency,action});
      if(action==='draft')setBill(blank);
      setNote('Saved');await load();
    }catch(e:any){setError(e.message)}finally{setBusy(false)}
  }
  async function capture(form:HTMLFormElement){
    setBusy(true);setError('');setNote('');
    try{
      const data=await api.post<any>(url+'/capture',new FormData(form));
      setBill({...blank,...data});setNote('Check every field against the original before saving.');
    }catch(e:any){setError(e.message)}finally{setBusy(false)}
  }
  function download(excel:boolean){
    const rows=book.bills.flatMap((b:any)=>{
      const payments=book.payments.filter((p:any)=>p.bill===b.id);
      return [[b.kind,b.supplier,b.number,b.due,b.currency,decimal(b.net),decimal(b.vat),b.state,decimal(b.paid),b.state==='Rejected'?'':decimal(b.net+b.vat-b.paid),'','','',b.id],
        ...payments.map((p:any)=>['Payment',b.supplier,b.number,'',b.currency,'','','','','',p.paid_on,p.reference,decimal(p.cents),b.id])];
    });
    exportSheet([['Type','Supplier','Invoice','Due','Currency','Net','VAT','Review','Paid','Balance','Payment date','Reference','Amount paid','Bill ID'],...rows],
      'accounts-'+project,excel).catch(e=>setError(e.message));
  }
  const f=book?.forecast;
  const money=(n:number|null)=>n==null?'—':book.currency+' '+decimal(n);
  return <details className="store-box">
    <summary className="cursor-pointer font-semibold">Bills, payments and projected margin</summary>
    {error&&<p role="alert" className="text-red-700">{error} <button className="ops-tab" onClick={()=>load().then(()=>setError('')).catch(e=>setError(e.message))}>Refresh</button></p>}
    {note&&<p role="status">{note}</p>}
    {book&&<fieldset disabled={busy} className="space-y-4 min-w-0 mt-4">
      <dl className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {Object.entries({Revenue:book.revenue,'Locked wages':book.wages,'Net warehouse transfers':book.stock,'Crew usage (informational)':book.consumed,'Approved bills excl. VAT':book.direct,'Forecast cost':book.cost,'Projected profit':book.profit}).map(([label,n])=>
          <div key={label}><dt className="text-xs">{label}</dt><dd className="font-semibold">{money(n as number|null)}</dd></div>)}
        <div><dt>Projected margin</dt><dd>{book.profit!=null&&book.revenue>0?(100*book.profit/book.revenue).toFixed(1)+'%':'—'}</dd></div>
      </dl>
      {book.mixed&&<p role="alert">Mixed currencies. Reconcile before forecasting.</p>}
      {!book.revenue&&<p>Set the contract value to calculate margin. Approved variations are included.</p>}
      {book.cost!=null&&book.budget>0&&book.cost>book.budget&&<p role="alert">Forecast exceeds budget by {money(book.cost-book.budget)}.</p>}
      <p>Crew usage shows issued materials less crew returns. It is not added again to forecast cost. Use direct project bills only. Exclude central stock purchases already charged through warehouse issues. Enter all other actual costs and remaining commitments once, including outstanding orders. Payments reduce balances only.</p>
      {book.authorise&&<form key={f?.version||0} className="store-row" onSubmit={e=>{e.preventDefault();save('forecast',{...values(e.currentTarget),version:f?.version||0})}}>
        <label>Other actual costs<input required name="other" type="number" step=".01" min="0" defaultValue={f?decimal(f.other):''}/></label>
        <label>Cost to complete<input required name="remaining" type="number" step=".01" min="0" defaultValue={f?decimal(f.remaining):''}/></label>
        <button className="store-btn">Save forecast</button>
      </form>}
      <details><summary className="cursor-pointer">Capture invoice, receipt or email</summary>
        <form className="space-y-2" onSubmit={e=>{e.preventDefault();capture(e.currentTarget)}}>
          <p>Send the selected document or pasted text to the configured AI provider for review. This replaces unsaved draft fields.</p>
          <input type="file" name="file" accept="image/jpeg,image/png,application/pdf"/>
          <textarea className="w-full" name="text" maxLength={12000} placeholder="Paste invoice or email text"/>
          <button className="ops-tab">Extract draft fields</button>
        </form>
      </details>
      <form className="store-row" onSubmit={e=>{e.preventDefault();save('draft',values(e.currentTarget))}}>
        <label>Type<select name="kind"><option>Supplier</option><option>Subcontractor</option></select></label>
        <label>Purchase order<select name="po" value={bill.po} onChange={e=>{const po=e.target.value;setBill({...bill,po,supplier:book.orders.find((p:any)=>p.id===po)?.vendor||bill.supplier})}}>
          <option value="">No order</option>{book.orders.filter((p:any)=>p.currency===book.currency).map((p:any)=><option key={p.id} value={p.id}>{p.po_number} · {p.vendor} · {p.amount}</option>)}</select></label>
        {(['supplier','number','due','net','vat'] as const).map((k,i)=><label key={k}>{['Supplier','Invoice no.','Due date','Net amount','VAT amount'][i]}
          <input required name={k} type={i===2?'date':i>2?'number':'text'} step={i>2?'.01':undefined} min={i>2?0:undefined} value={bill[k]} onChange={e=>setBill({...bill,[k]:e.target.value})}/></label>)}
        <button className="store-btn">Save draft · {book.currency}</button>
      </form>
      <div className="store-row"><select aria-label="Bill filter" value={filter} onChange={e=>setFilter(e.target.value)}><option>Open</option><option>All</option></select>
        <button className="ops-tab" onClick={()=>download(true)}>All bills · Excel</button><button className="ops-tab" onClick={()=>download(false)}>All bills · CSV</button></div>
      {book.bills.filter((b:any)=>filter==='All'||b.state==='Draft'||(b.state==='Approved'&&b.paid<b.net+b.vat)).map((b:any)=>{
        const balance=b.net+b.vat-b.paid;
        return <article className="border-t py-2" key={b.id}>
          <strong>{b.supplier} · {b.number} · {b.state}</strong> {b.kind} · {b.due} · {b.currency} {decimal(b.net)} + VAT {decimal(b.vat)}
          {b.po&&<p>Order {book.orders.find((p:any)=>p.id===b.po)?.po_number||'unavailable'}</p>}
          {book.authorise&&b.state==='Draft'&&<div className="store-row">
            <button className="ops-tab" onClick={()=>save('approve',{id:b.id})}>Approve bill</button>
            <button className="ops-tab" onClick={()=>save('reject',{id:b.id})}>Reject</button>
          </div>}
          {b.state==='Approved'&&<p>Paid {decimal(b.paid)} · Balance {decimal(balance)}</p>}
          {book.payments.filter((p:any)=>p.bill===b.id).map((p:any)=><p key={p.id}>{p.paid_on} · {p.reference} · {decimal(p.cents)}</p>)}
          {book.authorise&&b.state==='Approved'&&balance>0&&<form key={b.paid} className="store-row" onSubmit={e=>{e.preventDefault();save('payment',{id:b.id,previous:b.paid,...values(e.currentTarget)})}}>
            <label>Payment date<input required type="date" name="paid_on"/></label>
            <label>Bank reference<input required name="reference"/></label>
            <label>Paid amount<input required type="number" name="amount" step=".01" min=".01" max={decimal(balance)}/></label>
            <button className="ops-tab">Record external payment</button>
          </form>}
        </article>})}
    </fieldset>}
  </details>
}
