import React,{useState} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import {api,getApiBaseUrl} from '../api';
export function DrawingLink({doc}:{doc:any}){
  const [url,setUrl]=useState(''),[note,setNote]=useState(''),[busy,setBusy]=useState(false);
  async function update(action:string){
    setBusy(true);
    try{
      const data=await api.post<any>('/api/projects/'+doc.project_id+'/drawing-links',{action,id:doc.id,revision:String(doc.revision||'')});
      setUrl(data.token?new URL('/api/shared-drawing/'+data.token,new URL(getApiBaseUrl()||'/',location.href)).href:'');
      setNote(data.expires?'Expires '+new Date(data.expires).toLocaleString():'Links revoked');
    }catch(e:any){setNote(e.message)}finally{setBusy(false)}
  }
  return <details className="mt-2 whitespace-normal"><summary className="cursor-pointer">Share & QR</summary>
    <p>Anyone with the link can download this revision for 24 hours. Creating a link replaces the previous one.</p>
    {doc.status==='Approved'&&['Client','All'].includes(doc.visibility)&&<button disabled={busy} className="ops-tab" onClick={()=>update('share')}>Create link</button>}
    <button disabled={busy} className="ops-tab" onClick={()=>update('revoke')}>Revoke</button>
    {url&&<><QRCodeSVG value={url} size={180} marginSize={4}/><input aria-label="Download link" readOnly value={url} onFocus={e=>e.target.select()}/></>}
    <p role="status">{note}</p>
  </details>
}
