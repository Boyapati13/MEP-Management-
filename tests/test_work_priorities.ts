import assert from 'node:assert/strict';
import {actionable,dayKey,inList,stockGap,taskListParam} from '../src/workPriorities';

const day=dayKey(new Date(2026,11,15,0,1));
assert.equal(day,'2026-12-15');
const user={user_id:'u1',worker_id:'w1'};
const task={end:'2026-12-14',status:'Blocked',supervisor_id:'u1'};
for(const group of ['My tasks','Open','Overdue','Blocked'] as const)assert.ok(inList(task,group,user,day));
assert.ok(inList({assigned_worker_id:'w1'},'My tasks',user,day));
assert.ok(!inList({assigned_worker_id:'u1'},'My tasks',user,day));
assert.ok(!inList(task,'Unassigned',user,day));
assert.ok(inList({},'Unassigned',user,day));
assert.ok(!inList({},'Overdue',user,day));
assert.ok(inList({end:day},'Due today',user,day));
for(const closed of [{status:'Completed'},{progress:100},{status:'Cancelled'},{is_summary:1}]){
  assert.ok(!actionable(closed));
  assert.ok(!inList({...task,...closed},'Overdue',user,day));
}
assert.equal(taskListParam('list:Due today'),'Due today');
assert.equal(taskListParam('record-id'),'All');
assert.deepEqual(stockGap({current_stock:8,reserved:4,min_stock_level:7,unit_cost:2.5}),{available:4,shortfall:3,estimate:7.5});
assert.equal(stockGap({current_stock:0.3,reserved:0.1,min_stock_level:0.2,unit_cost:2}).shortfall,0);
console.log('PASS daily work filters, assignment identity and stock shortfalls');
