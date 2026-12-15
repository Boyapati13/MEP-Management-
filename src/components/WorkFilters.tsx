import React,{useEffect,useState} from 'react';
import {dayKey,inList,taskLists,type TaskList,type WorkUser} from '../workPriorities';

export function useWorkDay(){
  const [day,setDay]=useState(dayKey());
  useEffect(()=>{
    const refresh=()=>setDay(dayKey());
    const timer=setInterval(refresh,60000);
    window.addEventListener('focus',refresh);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',refresh)};
  },[]);
  return day;
}
export function WorkFilters({tasks,user,today,selected,onSelect}:{
  tasks:Parameters<typeof inList>[0][];user:WorkUser;today:string;selected?:TaskList;onSelect:(label:TaskList)=>void;
}){
  const daily:TaskList[]=user?.role==='SiteEngineer'
    ? ['My tasks','Due today','Blocked','Overdue']
    : ['Overdue','Due today','Blocked','Unassigned','My tasks'];
  const labels=selected?taskLists:daily;
  return <div className="flex flex-wrap gap-2 items-center" role="group" aria-label={selected?'Task filters':'Daily work'}>
    {!selected && <strong className="text-sm mr-2">Daily work</strong>}
    {labels.map(label=>{
      const count=tasks.filter(t=>inList(t,label,user,today)).length;
      return <button key={label} type="button" className="ops-tab" aria-pressed={selected?selected===label:undefined}
        onClick={()=>onSelect(label)}>{label} · {count}</button>;
    })}
  </div>;
}
