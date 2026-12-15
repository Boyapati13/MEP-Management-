import React,{useState} from 'react';
import {api} from '../api';
import './stores.css';

export function ListUpload({projectId,onDone}:{projectId?:string;onDone:()=>void}){
  const [file,setFile]=useState<File>(),[review,setReview]=useState<any>(),[busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const people=projectId!==undefined;
  const header=people?'employee_id,name,trade,employment_type,nationality,phone,email,site':'sku,material,unit,category,storage_location,current_stock,min_stock_level,unit_cost,currency';
  const url=people?'/api/projects/'+projectId+'/employee-list':'/api/warehouse/stock-list';
  async function send(input:File,token?:string){
    setBusy(true);setMessage('');setFile(input);
    const data=new FormData();data.append('file',input);
    if(token)data.append('confirm',token);
    try{
      const result=await api.post<any>(url,data);
      if(!token)setReview(result);
      else{setMessage(result.count+' records saved');setReview(null);onDone();}
    }catch(e:any){setMessage(e.message);setReview(null);}
    finally{setBusy(false);}
  }
  return <details className="store-box">
    <summary className="cursor-pointer font-semibold">Bulk upload · {people?'Employees':'Warehouse stock'}</summary>
    <div className="store-row mt-3">
      <a className="underline" download={people?'employees.csv':'warehouse.csv'} href={'data:text/csv;charset=utf-8,'+encodeURIComponent(header+'\r\n')}>CSV template</a>
      <label className="store-btn">Choose Excel or CSV<input hidden type="file" accept=".xlsx,.csv,.tsv" disabled={busy}
        onChange={e=>{const input=e.target.files?.[0];e.target.value='';if(input){setReview(null);send(input);}}}/></label>
      {busy && <span role="status">Processing…</span>}
    </div>
    <p className="mt-2">{people?'Match by employee ID. Blank cells keep existing values.':'Match by SKU. Current stock replaces the count. Blank cells keep existing values.'}</p>
    {message && <p role="status">{message}</p>}
    {review && file && <>
      <div className="store-row my-3"><b>{file.name}</b>{['Add','Update','Unchanged'].map(label=><span key={label}>{label} · {review.preview.filter((r:any)=>r.action===label).length}</span>)}</div>
      <div className="max-h-64 overflow-auto">
        {review.preview.map((row:any)=><div className="border-t py-2" key={row.code}><b>{row.code} · {row.action}</b> {row.fields}</div>)}
      </div>
      <div className="store-row mt-3">
        <button className="store-btn" disabled={busy} onClick={()=>send(file,review.token)}>Apply changes</button>
        <button disabled={busy} onClick={()=>setReview(null)}>Cancel</button>
      </div>
    </>}
  </details>;
}
