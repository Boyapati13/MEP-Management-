import React,{useState} from 'react';
import {api} from '../api';
import {exportFormalDocumentPdf} from '../utils/printDocument';

export function WeeklyUpdate({project}:{project:string}){
  const [end,setEnd]=useState(new Date().toISOString().slice(0,10));
  const [data,setData]=useState<any>(),[body,setBody]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function draft(rewrite:boolean){
    if(body&&!confirm('Replace the current draft?'))return;
    setBusy(true);setError('');
    try{
      const r=await api.post<any>('/api/progress_reports/auto-compile',{project_id:project,period_end:end,rewrite});
      setData(r);setBody(r.suggested_text||[r.executive_summary,r.milestone_summary,r.safety_summary,r.key_risks_issues,r.lookahead_narrative].join('\n\n'));
    }catch(e:any){setError(e.message)}finally{setBusy(false)}
  }
  return <details className="store-box"><summary className="cursor-pointer font-semibold">Weekly client update</summary>
    <div className="store-row"><label>Week ending <input type="date" disabled={busy} value={end} onChange={e=>setEnd(e.target.value)}/></label>
      <button className="store-btn" disabled={busy||!end} onClick={()=>draft(false)}>Draft from records</button>
      <button className="ops-tab" disabled={busy||!end} onClick={()=>draft(true)}>Draft with AI</button></div>
    <p>AI sends the report summary to the configured provider. Review for accuracy and remove private information before sharing. Nothing is sent to clients.</p>
    {error&&<p role="alert">{error}</p>}
    {data&&<><h3>{data.title}</h3>
      {data.suggested_text&&<details><summary>Check source records</summary><p className="whitespace-pre-line">{[data.executive_summary,data.milestone_summary,data.safety_summary,data.key_risks_issues,data.lookahead_narrative].join('\n')}</p></details>}
      <textarea className="w-full border rounded p-3" aria-label="Client update draft" rows={10} value={body} onChange={e=>setBody(e.target.value)}/>
      <button className="ops-tab" disabled={busy||!body.trim()} onClick={()=>exportFormalDocumentPdf({documentType:'Client update',referenceCode:data.report_number,title:data.title,columns:[{key:'text',label:'Project update'}],rows:body.split('\n').filter(Boolean).map(text=>({text})),signatures:[]})}>Review PDF</button>
    </>}
  </details>
}
