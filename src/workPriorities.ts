export const taskLists = ['All','Open','My tasks','Overdue','Due today','Blocked','Unassigned','In progress','Completed','With photo'] as const;
export type TaskList = typeof taskLists[number];
export type WorkUser = {id?:string; user_id?:string; worker_id?:string; role?:string};
type Work = {
  status?:string; progress?:number; end?:string; end_date?:string;
  supervisor_id?:string; assigned_supervisor_id?:string; assigned_worker_id?:string;
  assignee?:string; evidence_url?:string; is_summary?:number|boolean;
};

export function dayKey(date=new Date()){
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
export function deadline(task:Work){
  const value=(task.end || task.end_date || '').slice(0,10);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}
export function complete(task:Work){
  return /^(done|closed|completed)$/i.test(task.status || '') || Number(task.progress)>=100;
}
export function actionable(task:Work){
  return !task.is_summary && !complete(task) && !/^cancel[l]?ed$/i.test(task.status||'');
}
export function inList(task:Work,list:TaskList,user:WorkUser,today:string){
  if(list==='All')return true;
  if(list==='Completed')return complete(task);
  if(list==='With photo')return Boolean(task.evidence_url);
  if(!actionable(task))return false;
  const supervisor=task.supervisor_id || task.assigned_supervisor_id;
  const uid=user?.user_id || user?.id;
  switch(list){
    case 'Open': return true;
    case 'My tasks': return Boolean((uid && supervisor===uid) || (user?.worker_id && task.assigned_worker_id===user.worker_id));
    case 'Unassigned': return !supervisor && !task.assigned_worker_id && !String(task.assignee||'').trim();
    case 'Overdue': return !!deadline(task) && deadline(task)<today;
    case 'Due today': return deadline(task)===today;
    case 'Blocked': return task.status==='Blocked';
    case 'In progress': return task.status==='In Progress';
  }
}
export function taskListParam(param:string):TaskList{
  return taskLists.find(label=>'list:'+label===param) || 'All';
}

type Stock={current_stock:number;reserved:number;min_stock_level:number;unit_cost:number};
export function stockGap(item:Stock){
  const available=Number((item.current_stock-item.reserved).toFixed(3));
  const shortfall=Math.max(0,Number((item.min_stock_level-available).toFixed(3)));
  return {available,shortfall,estimate:Number((shortfall*item.unit_cost).toFixed(2))};
}
