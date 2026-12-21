import React from 'react'

type Scheduled={id:number,name:string,fieldhub_planned_start?:string|false,date_deadline:string,state:string}
const dateValue=(value?:string|false)=>value?Date.parse(value+'T00:00:00Z'):NaN
export function Gantt<T extends Scheduled>({rows,open}:{rows:T[],open:(row:T)=>void}){
 const day=86400000
 const ordered=rows.map(row=>({row,start:dateValue(row.fieldhub_planned_start),end:dateValue(row.date_deadline)}))
 const valid=ordered.filter(t=>t.end>=t.start).sort((a,b)=>a.start-b.start)
 const rest=ordered.filter(t=>!(t.end>=t.start))
 const first=Math.min(...valid.map(t=>t.start)),last=Math.max(...valid.map(t=>t.end))
 const duration=last-first+day
 const percent=(ms:number)=>100*ms/duration+'%'
 return <section aria-label="Gantt schedule" className="overflow-auto">
  {!!valid.length&&<div className="gantt">
   <div className="line"><strong>Planned dates</strong><span>{new Date(first).toISOString().slice(0,10)} — {new Date(last).toISOString().slice(0,10)}</span></div>
   {valid.map(({row,start,end})=><button key={row.id} onClick={()=>open(row)}>
    <span>{row.name}<small>{row.fieldhub_planned_start} — {row.date_deadline}</small></span>
    <span className="track"><span style={{marginLeft:percent(start-first),width:percent(end-start+day),background:row.state==='1_done'?'#159978':'var(--accent)'}}/></span>
   </button>)}
  </div>}
  {!!rest.length&&<><h2>Dates to confirm</h2><p>Both planned start and due date are required to draw a bar.</p>
   {rest.map(({row})=><button key={row.id} onClick={()=>open(row)}>{row.name}</button>)}</>}
 </section>
}
