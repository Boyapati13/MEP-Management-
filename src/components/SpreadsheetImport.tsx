import React,{useState,useRef} from 'react';
import {api} from '../api';
const headers={employees:'employee_id,name,trade,employment_type,nationality,phone,email',inventory:'sku,material,unit,storage_location,current_stock,min_stock_level,unit_cost',boq:'item_number,description,unit,tender_quantity,tender_rate,discipline,system,area'};
export function SpreadsheetImport({kind,projectId,onImported}:{kind:keyof typeof headers;projectId:string;onImported:()=>void}){
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[file,setFile]=useState<File|null>(null),[result,setResult]=useState<any>(null),[error,setError]=useState('');
 const input=useRef<HTMLInputElement>(null);
 const reset=()=>{setFile(null);setResult(null);setError('');if(input.current)input.current.value='';};
 async function send(confirm:boolean){if(!file||!projectId||projectId==='ALL')return;setBusy(true);setError('');
 try{const data=new FormData();data.append('file',file);data.append('project_id',projectId);data.append('confirm',String(confirm));const r=await api.post<any>('/api/spreadsheet-import/'+kind,data);setResult(r);if(r.imported){onImported();setFile(null);if(input.current)input.current.value='';}}catch(e){setError(e instanceof Error?e.message:'Import failed');}finally{setBusy(false);}}
 return <><button type="button" disabled={!projectId||projectId==='ALL'} title="Select a project first" className="px-3 py-2 rounded border border-slate-300 text-sm disabled:opacity-50" onClick={()=>{reset();setOpen(true);}}>Import Excel</button>
 {open&&<div className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4"><section role="dialog" aria-modal="true" aria-label="Import spreadsheet" className="bg-white text-slate-900 rounded-xl p-5 max-w-3xl w-full max-h-[85vh] overflow-auto space-y-4">
 <div className="flex justify-between"><h2 className="font-semibold text-lg">Import {kind}</h2><button type="button" disabled={busy} onClick={()=>setOpen(false)}>Close</button></div>
 <p className="text-sm">Select a project-specific .xlsx or .csv file. Existing records are not overwritten. Use one worksheet and the template headers.</p>
 <button type="button" className="text-blue-700 underline text-sm" onClick={()=>{const url=URL.createObjectURL(new Blob([headers[kind]+'\n'],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download=kind+'-template.csv';a.click();URL.revokeObjectURL(url);}}>Download Excel-compatible template</button>
 <input ref={input} type="file" accept=".xlsx,.csv" disabled={busy} onChange={e=>{setFile(e.target.files?.[0]||null);setResult(null);setError('');}}/>
 <div className="flex gap-2"><button type="button" disabled={busy||!file} className="px-3 py-2 rounded border disabled:opacity-50" onClick={()=>send(false)}>Validate and preview</button>
 {result?.count>0&&!result.errors?.length&&!result.imported&&<button type="button" disabled={busy||!file} className="px-3 py-2 bg-blue-700 text-white rounded disabled:opacity-50" onClick={()=>send(true)}>Confirm {result.count} rows</button>}</div>
 {busy&&<p role="status">Processing spreadsheet…</p>}{error&&<p role="alert" className="text-red-700">{error}</p>}
 {result?.imported>0&&<p role="status" className="text-green-700">Imported {result.imported} records.</p>}
 {result?.errors?.length>0&&<div role="alert" className="text-red-700 text-sm"><p>No records saved. Correct {result.errors.length} validation errors:</p>{result.errors.slice(0,50).map((x:string,i:number)=><p key={i}>{x}</p>)}</div>}
 {result?.preview?.length>0&&<div className="overflow-auto"><p className="text-sm">First {result.preview.length} of {result.count} rows</p><table className="text-xs w-full"><thead><tr>{Object.keys(result.preview[0]).map(k=><th key={k} className="p-2 text-left">{k}</th>)}</tr></thead><tbody>{result.preview.map((r:any,i:number)=><tr key={i}>{Object.values(r).map((v:any,j:number)=><td key={j} className="p-2 border-t">{String(v??'')}</td>)}</tr>)}</tbody></table></div>}
 </section></div>}</>;
}
