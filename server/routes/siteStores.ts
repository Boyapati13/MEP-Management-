import {reconcileWarehouse} from "../services/warehouseReconciliation";
import {registerMaterialReturns} from './materialReturns';
import type { Express, Request } from 'express';
import { randomUUID } from 'node:crypto';
import { db } from '../db/connection';
import { authRequired, canEdit, hasProjectAccess } from '../middleware/auth';
import { writeAudit } from '../services/auditService';

export class InputError extends Error {
  constructor(message:string, public status=422) { super(message); }
}
export function check(value:unknown, message:string, status=422): asserts value {
  if (!value) throw new InputError(message,status);
}
export function transaction<T>(work:()=>T) {
  db.exec('BEGIN IMMEDIATE');
  try { const result=work(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}
export function project(req:Request) {
  const pid=req.params.pid;
  check(hasProjectAccess(req.user!,pid) && db.prepare('SELECT id FROM projects WHERE id=?').get(pid),'Project unavailable',403);
  return pid;
}
export function warehouse(role:string) {
  return ['Admin','ProjectManager','CommercialManager'].includes(role);
}
export function owner(req:Request) {
  const org=req.user!.company_id || '';
  if (org) check(db.prepare("SELECT id FROM companies WHERE id=? AND status='Active'").get(org),'Company unavailable',403);
  return org;
}
function scope(req:Request) {
  const pid=project(req), u=req.user!;
  const staff=warehouse(u.role) || u.role==='SiteEngineer';
  const worker=db.prepare("SELECT id,name FROM workers WHERE project_id=? AND user_id=? AND status='Active'").get(pid,u.user_id);
  check(staff || (u.role==='Worker' && worker),'Store access denied',403);
  return {pid,u,staff,org:owner(req)};
}

type Line={id:string; material:string; sku:string; unit:string; requested:number; received:number};
const round=(n:number)=>Math.round(n*1000)/1000;
const valid=(n:unknown)=>typeof n==='number' && n>=0 && n<=1e9 && n===round(n);
function clean(value:unknown) { return typeof value==='string'?value.trim().slice(0,200):''; }
const base='/api/projects/:pid/store-orders';

function transferItems(pid:string,line:Line,org:string) {
  const item=db.prepare(`SELECT w.unit_cost,w.category,w.currency,p.currency AS project_currency
    FROM warehouse_stock w JOIN projects p ON p.id=?
    WHERE w.id=? AND w.owner=? AND w.sku=? AND w.unit=? AND w.material=?`)
    .get(pid,line.id,org,line.sku,line.unit,line.material);
  check(item && line.sku.trim(),'Warehouse material changed. Review the order.',409);
  check(item.currency===item.project_currency,'Warehouse and project currencies must match before transfer',409);
  const matches=db.prepare(`SELECT id,unit,material,current_stock,unit_cost FROM inventory_items
    WHERE project_id=? AND trim(sku)=trim(?) COLLATE NOCASE LIMIT 2`).all(pid,line.sku);
  check(matches.length<=1,'Resolve duplicate project SKU '+line.sku,409);
  const existing=matches[0];
  if(existing){
    const same=(a:unknown,b:string)=>String(a).trim().toLowerCase()===b.trim().toLowerCase();
    check(same(existing.unit,line.unit)&&same(existing.material,line.material),
      'Project SKU '+line.sku+' has a different material or unit',409);
  }
  return {existing,item};
}

// Only called inside the signed receipt transaction, after the warehouse debit.
function creditProject(pid:string,line:Line,qty:number,org:string,destination:string,
  order:string,receipt:string,recipient:string,now:string,posting:string) {
  const {existing,item}=transferItems(pid,line,org);
  const cost=Number(item.unit_cost);
  const stockId=existing?String(existing.id):randomUUID();
  if(existing){
    const prior=Number(existing.current_stock);
    check(prior>=0,'Check the project balance for '+line.sku,409);
    const average=(prior*Number(existing.unit_cost)+qty*cost)/(prior+qty);
    db.prepare('UPDATE inventory_items SET current_stock=ROUND(current_stock+?,9),unit_cost=?,last_updated=? WHERE project_id=? AND id=?')
      .run(qty,average,now,pid,stockId);
  }else{
    db.prepare(`INSERT INTO inventory_items(id,project_id,sku,material,category,unit,storage_location,current_stock,unit_cost,last_updated,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(stockId,pid,line.sku,line.material,item.category||'MEP Material',line.unit,destination,qty,cost,now,now);
  }
  db.prepare(`INSERT INTO stock_movements (id,project_id,inventory_item_id,movement_type,quantity,unit_cost,reference_no,notes,created_by,created_at)
    VALUES(?,?,?,'IN_WAREHOUSE',?,?,?,?,?,?)`).run(posting,pid,stockId,qty,cost,order,
      'Warehouse delivery · '+destination+' · Receipt '+receipt,recipient,now);
}

export function registerStores(app:Express) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS warehouse_stock (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, sku TEXT NOT NULL COLLATE NOCASE, material TEXT NOT NULL,
      unit TEXT NOT NULL, storage_location TEXT, category TEXT, current_stock REAL NOT NULL DEFAULT 0,
      min_stock_level REAL DEFAULT 0, unit_cost REAL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'EUR',
      last_updated TEXT, UNIQUE(owner,sku)
    );
    CREATE TABLE IF NOT EXISTS warehouse_ledger (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, item_id TEXT NOT NULL, project_id TEXT, job_ref TEXT,
      order_id TEXT, receipt_id TEXT, quantity REAL NOT NULL, unit_cost REAL NOT NULL, currency TEXT NOT NULL,
      actor TEXT NOT NULL, posted TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ledger_by_company ON warehouse_ledger(owner,posted);
    CREATE TABLE IF NOT EXISTS warehouse_transfer_numbers (number INTEGER PRIMARY KEY AUTOINCREMENT);
    CREATE TABLE IF NOT EXISTS site_orders (
      owner TEXT NOT NULL, job_ref TEXT NOT NULL,
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, destination TEXT NOT NULL,
      requester TEXT NOT NULL, requested_by TEXT NOT NULL, receiver TEXT NOT NULL, recipient TEXT NOT NULL,
      state TEXT NOT NULL, lines TEXT NOT NULL, created_at TEXT NOT NULL,
      accepted_by TEXT, accepted_at TEXT, warehouse_name TEXT, reason TEXT, version INTEGER DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS site_orders_project ON site_orders(project_id,receiver);
    CREATE TABLE IF NOT EXISTS site_reservations (
      order_id TEXT NOT NULL, item_id TEXT NOT NULL, quantity REAL NOT NULL, PRIMARY KEY(order_id,item_id)
    );
    CREATE INDEX IF NOT EXISTS reserved_item ON site_reservations(item_id);
    CREATE TABLE IF NOT EXISTS site_receipts (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, signer_id TEXT NOT NULL, signer TEXT NOT NULL,
      signed_at TEXT NOT NULL, quantities TEXT NOT NULL, signature TEXT NOT NULL, note TEXT
    );
    CREATE INDEX IF NOT EXISTS receipt_order ON site_receipts(order_id);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS restocks (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, item_id TEXT NOT NULL,
      quantity REAL NOT NULL, received REAL NOT NULL DEFAULT 0, unit TEXT NOT NULL, currency TEXT NOT NULL,
      state TEXT NOT NULL, created TEXT NOT NULL, requester TEXT NOT NULL, quotes TEXT DEFAULT '[]',
      chosen TEXT, approver TEXT, version INTEGER DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS active_restock ON restocks(owner,item_id)
      WHERE state IN ('Requested','Approved');
    CREATE TABLE IF NOT EXISTS bin_moves (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, item_id TEXT NOT NULL, previous TEXT,
      destination TEXT NOT NULL, actor TEXT NOT NULL, posted TEXT NOT NULL
    );
  `);
  app.post('/api/warehouse/move',authRequired,(req,res)=>{
    const u=req.user!, org=owner(req), {id,previous,destination}=req.body||{};
    check(warehouse(u.role),'Warehouse access required',403);
    const bin=clean(destination);
    check(typeof id==='string' && bin && typeof previous==='string' && bin!==previous,'Choose another bin');
    const now=new Date().toISOString();
    transaction(()=>{
      check(db.prepare("UPDATE warehouse_stock SET storage_location=?,last_updated=? WHERE owner=? AND id=? AND COALESCE(storage_location,'')=?")
        .run(bin,now,org,id,previous).changes===1,'Bin changed. Refresh stock.',409);
      db.prepare('INSERT INTO bin_moves VALUES(?,?,?,?,?,?,?)').run(randomUUID(),org,id,previous,bin,u.user_id,now);
    });
    res.json({ok:true});
  });
  const replenish='/api/warehouse/restocks';
  app.post(replenish,authRequired,(req,res)=>{
    const u=req.user!, org=owner(req), ids=req.body?.ids;
    check(warehouse(u.role),'Warehouse access required',403);
    check(Array.isArray(ids)&&ids.length>0&&ids.length<=500&&ids.every(id=>typeof id==='string'),'Select 1–500 materials');
    const count=transaction(()=>{
      const insert=db.prepare(`INSERT INTO restocks(id,owner,item_id,quantity,unit,currency,state,created,requester)
        SELECT ?,owner,id,ROUND(min_stock_level-current_stock+COALESCE((SELECT SUM(quantity) FROM site_reservations WHERE item_id=i.id),0),3) AS gap,
        unit,currency,'Requested',?,? FROM warehouse_stock i WHERE owner=? AND id=? AND gap>0 AND NOT EXISTS
        (SELECT 1 FROM restocks WHERE item_id=i.id AND state IN ('Requested','Approved'))`);
      const now=new Date().toISOString();
      return ids.reduce((n,id)=>n+Number(insert.run(randomUUID(),now,u.user_id,org,id).changes),0);
    });
    res.json({count});
  });
  app.post(replenish+'/:id/:action',authRequired,(req,res)=>{
    const u=req.user!, org=owner(req), body=req.body||{}, {id,action}=req.params;
    check(warehouse(u.role),'Warehouse access required',403);
    const state=transaction(()=>{
      const row=db.prepare('SELECT * FROM restocks WHERE id=? AND owner=?').get(id,org) as any;
      check(row && row.version===body.version && ['Requested','Approved'].includes(row.state),'Request changed. Refresh stock.',409);
      const quotes=JSON.parse(row.quotes);
      if(action==='cancel'){
        check(!row.received && (row.state==='Requested'||u.role!=='ProjectManager'),'Cannot cancel this request',403);
        row.state='Cancelled';
      }else if(action==='receive'){
        const {quantity,reference}=body;
        check(row.state==='Approved'&&valid(quantity)&&quantity>0&&round(quantity+row.received)<=row.quantity&&clean(reference),'Check the remaining quantity and delivery reference');
        const price=quotes.find((q:any)=>q.id===row.chosen).price;
        const now=new Date().toISOString();
        check(!db.prepare('SELECT id FROM warehouse_ledger WHERE owner=? AND item_id=? AND trim(job_ref)=? COLLATE NOCASE AND project_id IS NULL').get(org,row.item_id,clean(reference)),'Reference already used',409);
        check(db.prepare(`UPDATE warehouse_stock SET current_stock=ROUND(current_stock+?,3),
          unit_cost=ROUND((current_stock*unit_cost+?*?)/(current_stock+?),6),last_updated=?
          WHERE owner=? AND id=? AND unit=? AND currency=?`).run(quantity,quantity,price,quantity,now,org,row.item_id,row.unit,row.currency).changes===1,'Check stock unit and currency',409);
        db.prepare(`INSERT INTO warehouse_ledger(id,owner,item_id,job_ref,quantity,unit_cost,currency,actor,posted,receipt_id)
          VALUES(?,?,?,?,?,?,?,?,?,?)`).run(randomUUID(),org,row.item_id,clean(reference),quantity,price,row.currency,u.user_id,now,id);
        row.received=round(quantity+row.received);
        if(row.received===row.quantity)row.state='Received';
      }else{
        check(row.state==='Requested','Already approved',409);
        if(action==='quote'){
          const supplier=clean(body.supplier),price=body.price;
          check(supplier && valid(price) && price>0 && quotes.length<50,'Check supplier and unit price');
          check(!quotes.some((q:any)=>q.supplier.toLowerCase()===supplier.toLowerCase()),'Supplier already quoted',409);
          quotes.push({id:randomUUID(),supplier,price,by:u.user_id});
        }else{
          check(action==='approve' && ['Admin','CommercialManager'].includes(u.role),'Commercial approval required',403);
          check(quotes.some((q:any)=>q.id===body.quote),'Choose a quote');
          row.state='Approved';row.chosen=body.quote;row.approver=u.user_id;
        }
      }
      db.prepare('UPDATE restocks SET state=?,received=?,quotes=?,chosen=?,approver=?,version=version+1 WHERE id=?')
        .run(row.state,row.received,JSON.stringify(quotes),row.chosen,row.approver,id);
      return row.state;
    });
    writeAudit(u.user_id,'restocks',id,'',action,null,{state});
    res.json({state});
  });
  db.exec('CREATE INDEX IF NOT EXISTS warehouse_order_postings ON warehouse_ledger(order_id,owner,project_id)');
  app.post('/api/warehouse/reconcile',authRequired,(req,res)=>{
    const u=req.user!, org=owner(req);
    check(u.role==='Admin','Administrator required',403);
    res.json(transaction(()=>reconcileWarehouse(org,u.user_id)));
  });
  app.get('/api/warehouse',authRequired,(req,res)=>{
    const u=req.user!, org=owner(req);
    check(warehouse(u.role),'Warehouse access required',403);
    const items=db.prepare(`SELECT i.*,COALESCE((SELECT ROUND(SUM(quantity),3) FROM site_reservations
      WHERE item_id=i.id),0) reserved FROM warehouse_stock i WHERE owner=? ORDER BY material`).all(org);
    const journal=db.prepare(`SELECT l.*,i.sku,i.material,i.unit,p.name job,p.code,u.name actor_name
      FROM warehouse_ledger l JOIN warehouse_stock i ON i.id=l.item_id LEFT JOIN users u ON u.id=l.actor
      LEFT JOIN projects p ON p.id=l.project_id WHERE l.owner=? ORDER BY posted DESC`).all(org) as any[];
    const queue=db.prepare(`SELECT o.id,o.project_id,o.job_ref,o.destination,o.state,o.recipient,p.name job,p.code
      FROM site_orders o JOIN projects p ON o.project_id=p.id WHERE o.owner=? AND o.state IN ('Requested','Accepted','Partial')
      ORDER BY o.created_at`).all(org) as any[];
    const visible=(row:any)=>!row.project_id || hasProjectAccess(u,row.project_id);
    const restocks=db.prepare(`SELECT r.*,i.sku,i.material,u.name requested_by,a.name approved_by FROM restocks r
      JOIN warehouse_stock i ON i.id=r.item_id LEFT JOIN users u ON u.id=r.requester LEFT JOIN users a ON a.id=r.approver
      WHERE r.owner=? ORDER BY r.created DESC`).all(org).map((r:any)=>({...r,quotes:JSON.parse(r.quotes)}));
    const moves=db.prepare(`SELECT m.*,i.sku,u.name FROM bin_moves m JOIN warehouse_stock i ON i.id=m.item_id
      LEFT JOIN users u ON u.id=m.actor WHERE m.owner=? ORDER BY m.posted DESC LIMIT 100`).all(org);
    res.json({reconciliation:u.role==='Admin'?reconcileWarehouse(org):undefined,items,moves,restocks,canApprove:u.role!=='ProjectManager',journal:journal.filter(visible),queue:queue.filter(visible)});
  });
  app.post('/api/warehouse/receive',authRequired,(req,res)=>{
    const org=owner(req), u=req.user!, {id,quantity,reference}=req.body||{};
    check(warehouse(u.role),'Warehouse access required',403);
    check(valid(quantity) && quantity>0 && clean(reference) && typeof id==='string','Enter quantity and delivery reference');
    const now=new Date().toISOString();
    transaction(()=>{
      check(!db.prepare('SELECT id FROM warehouse_ledger WHERE owner=? AND item_id=? AND trim(job_ref)=? COLLATE NOCASE AND project_id IS NULL').get(org,id,clean(reference)),'Reference already used for this item',409);
      check(db.prepare('UPDATE warehouse_stock SET current_stock=ROUND(current_stock+?,3),last_updated=? WHERE owner=? AND id=?')
        .run(quantity,now,org,id).changes===1,'Unknown material');
      db.prepare(`INSERT INTO warehouse_ledger(id,owner,item_id,job_ref,quantity,unit_cost,currency,actor,posted)
        SELECT ?,owner,id,?,?,unit_cost,currency,?,? FROM warehouse_stock WHERE id=?`)
        .run(randomUUID(),clean(reference),quantity,u.user_id,now,id);
    });
    writeAudit(u.user_id,'warehouse_stock',id,'','receive',null,{quantity});
    res.json({ok:true});
  });
  db.exec('CREATE TABLE IF NOT EXISTS issue_cost_codes (posting TEXT PRIMARY KEY, boq TEXT, actor TEXT, updated TEXT)');
  const crew='/api/projects/:pid/crew-load';
  function roster(req:Request){
    const pid=project(req),u=req.user!,org=owner(req),date=String(req.query.date||'');
    check(['Admin','ProjectManager'].includes(u.role)&&canEdit(u,'tasks'),'Schedule access required',403);
    check(/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date,'Choose a date');
    const people=db.prepare(`SELECT w.id,w.name,w.trade,w.employee_id,
      EXISTS(SELECT 1 FROM leave_requests l WHERE l.project_id=w.project_id AND l.status='Approved'
        AND (l.worker_id=w.id OR (w.user_id<>'' AND l.user_id=w.user_id)) AND ? BETWEEN l.start_date AND l.end_date) away,
      (SELECT COUNT(*) FROM tasks t WHERE t.project_id=w.project_id AND t.assigned_worker_id=w.id
        AND COALESCE(t.progress,0)<100 AND LOWER(COALESCE(t.status,'')) NOT IN ('completed','done','closed','cancelled','canceled')
        AND ? BETWEEN SUBSTR(t.start,1,10) AND SUBSTR(t.end,1,10)) jobs
      FROM workers w WHERE w.project_id=? AND w.status='Active' AND (?='' OR w.company_id=?)
      AND (NOT EXISTS(SELECT 1 FROM worker_assignments a WHERE a.worker_id=w.id AND a.project_id=w.project_id) OR
        EXISTS(SELECT 1 FROM worker_assignments a WHERE a.worker_id=w.id AND a.project_id=w.project_id AND a.status='Active'
        AND COALESCE(NULLIF(a.start_date,''),'0000')<=? AND COALESCE(NULLIF(a.end_date,''),'9999')>=?))
      ORDER BY away,jobs,w.name`).all(date,date,pid,org,org,date,date);
    return {pid,people,date};
  }
  app.get(crew,authRequired,(req,res)=>res.json(roster(req)));
  app.post(crew,authRequired,(req,res)=>{
    const {worker,ids}=req.body||{};
    check(typeof worker==='string' && Array.isArray(ids) && ids.length>0 && ids.length<=100 && ids.every(id=>typeof id==='string'),'Choose 1–100 tasks');
    transaction(()=>{
      const {people,pid,date}=roster(req);
      const person=people.find(p=>p.id===worker);
      check(person&&!person.away,'Employee unavailable',409);
      const assign=db.prepare(`UPDATE tasks SET assigned_worker_id=?,assignee=? WHERE project_id=? AND id=?
        AND COALESCE(assigned_worker_id,'')='' AND TRIM(COALESCE(assignee,''))='' AND COALESCE(is_summary,0)=0
        AND COALESCE(progress,0)<100 AND LOWER(COALESCE(status,'')) NOT IN ('completed','done','closed','cancelled','canceled')
        AND ? BETWEEN SUBSTR(start,1,10) AND SUBSTR(end,1,10)
        AND NOT EXISTS(SELECT 1 FROM leave_requests l JOIN workers w ON w.id=?
          WHERE l.project_id=tasks.project_id AND l.status='Approved' AND (l.worker_id=w.id OR (w.user_id<>'' AND l.user_id=w.user_id))
          AND l.start_date<=SUBSTR(tasks.end,1,10) AND l.end_date>=SUBSTR(tasks.start,1,10))`);
      for(const id of ids)check(assign.run(worker,person.name,pid,id,date,worker).changes===1,'Task changed or leave overlaps. Refresh schedule.',409);
    });
    writeAudit(req.user!.user_id,'tasks',ids[0],req.params.pid,'crew_assignment',null,{worker,ids});
    res.json({count:ids.length});
  });
  registerMaterialReturns(app);
  const costs='/api/projects/:pid/material-costs';
  app.get(costs,authRequired,(req,res)=>{
    const {pid,u,org}=scope(req);
    check(warehouse(u.role),'Commercial access required',403);
    res.json(db.prepare(`SELECT l.id,l.posted,l.job_ref,ROUND(l.quantity+COALESCE((SELECT SUM(r.quantity) FROM material_returns r WHERE r.issue=l.id AND r.state='Received'),0),3) quantity,l.currency,l.unit_cost,i.sku,i.material,i.unit,
      c.boq,b.item_number,c.updated FROM warehouse_ledger l JOIN warehouse_stock i ON i.id=l.item_id
      LEFT JOIN issue_cost_codes c ON c.posting=l.id LEFT JOIN boq_items b ON b.id=c.boq AND b.project_id=l.project_id
      WHERE l.project_id=? AND l.owner=? AND l.receipt_id IS NOT NULL AND l.quantity<0 ORDER BY l.posted DESC`).all(pid,org));
  });
  app.post(costs,authRequired,(req,res)=>{
    const {pid,u,org}=scope(req);
    check(warehouse(u.role),'Commercial access required',403);
    const {id,boq,previous}=req.body||{};
    check(typeof id==='string' && typeof boq==='string' && typeof previous==='string','Select an issue and BOQ item');
    transaction(()=>{
      const entry=db.prepare(`SELECT COALESCE(c.boq,'') prior FROM warehouse_ledger l LEFT JOIN issue_cost_codes c ON c.posting=l.id
        WHERE l.id=? AND l.project_id=? AND l.owner=? AND l.receipt_id IS NOT NULL AND l.quantity<0`).get(id,pid,org);
      check(entry && entry.prior===previous,'Issue unavailable or changed. Refresh first.',409);
      check(!boq||db.prepare('SELECT id FROM boq_items WHERE project_id=? AND id=?').get(pid,boq),'Invalid BOQ item');
      db.prepare('INSERT OR REPLACE INTO issue_cost_codes VALUES(?,?,?,?)').run(id,boq||null,u.user_id,new Date().toISOString());
    });
    writeAudit(u.user_id,'issue_cost_codes',id,pid,'allocate',{boq:previous},{boq});
    res.json({ok:true});
  });
  app.get(base,authRequired,(req,res)=>{
    const {pid,u,staff,org}=scope(req);
    const orders=db.prepare(`SELECT * FROM site_orders WHERE project_id=? AND ((owner=? AND ?=1) OR receiver=?) ORDER BY created_at DESC`)
      .all(pid,org,Number(staff),u.user_id) as any[];
    const people=db.prepare(`SELECT w.user_id,w.name,w.employee_id FROM workers w
      JOIN users u ON u.id=w.user_id JOIN project_memberships pm ON pm.user_id=u.id AND pm.project_id=w.project_id
      WHERE w.project_id=? AND w.status='Active' AND u.status='Active' AND pm.active=1 AND u.role='Worker'
      AND (u.company_id IS NULL OR u.company_id='' OR EXISTS
        (SELECT 1 FROM project_companies pc JOIN companies c ON pc.company_id=c.id WHERE pc.project_id=w.project_id AND c.id=u.company_id AND c.status='Active'))
      AND (?=1 OR w.user_id=?) ORDER BY w.name`).all(pid,Number(staff),u.user_id);
    const items=db.prepare(`SELECT id,material,sku,unit,storage_location,ROUND(current_stock-
      COALESCE((SELECT SUM(quantity) FROM site_reservations WHERE item_id=i.id),0),3) available
      FROM warehouse_stock i WHERE owner=? ORDER BY material`).all(org);
    const receipts=db.prepare('SELECT * FROM site_receipts WHERE order_id=? ORDER BY signed_at');
    const job=db.prepare('SELECT code,name FROM projects WHERE id=?').get(pid);
    res.json({items,people,job:job?.code||job?.name,warehouse:warehouse(u.role),orders:orders.map(o=>({...o,lines:JSON.parse(o.lines),
      canSign:o.receiver===u.user_id,receipts:receipts.all(o.id).map((r:any)=>({...r,
        quantities:JSON.parse(r.quantities),signature:JSON.parse(r.signature)}))}))});
  });

  app.post(base,authRequired,(req,res)=>{
    const {pid,u,staff,org}=scope(req);
    const body=req.body||{};
    const now=new Date().toISOString();
    const destination=clean(body.destination), receiver=staff?clean(body.receiver):u.user_id;
    check(destination && receiver,'Select a recipient and enter a delivery location');
    const person=db.prepare(`SELECT w.name FROM workers w JOIN users u ON w.user_id=u.id
      JOIN project_memberships pm ON pm.user_id=w.user_id AND pm.project_id=w.project_id
      WHERE w.project_id=? AND w.user_id=? AND w.status='Active' AND pm.active=1 AND u.status='Active' AND u.role='Worker'`).get(pid,receiver);
    check(person,'Select an active employee with mobile access');
    check(Array.isArray(body.lines) && body.lines.length && body.lines.length<=150,'Select 1–150 materials');
    const seen=new Set<string>();
    const lines=body.lines.map((line:any)=>{
      check(typeof line?.id==='string' && !seen.has(line.id) && valid(line.quantity) && line.quantity>0,'Check quantities and duplicate lines');
      seen.add(line.id);
      const item=db.prepare('SELECT id,material,sku,unit FROM warehouse_stock WHERE owner=? AND id=?').get(org,line.id);
      check(item,'Material unavailable');
      return {...item,requested:line.quantity,received:0};
    });
    const id=transaction(()=>{
      const seq=db.prepare('INSERT INTO warehouse_transfer_numbers DEFAULT VALUES').run().lastInsertRowid;
      const id='WH-'+now.slice(0,4)+'-'+String(seq).padStart(6,'0');
      db.prepare(`INSERT INTO site_orders(owner,job_ref,id,project_id,destination,requester,requested_by,receiver,recipient,state,lines,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,'Requested',?,?)`).run(org,clean(body.job_ref)||pid,id,pid,destination,u.user_id,u.name,receiver,person.name,JSON.stringify(lines),now);
      return id;
    });
    writeAudit(u.user_id,'site_orders',id,pid,'requested',null,{receiver});
    res.status(201).json({id});
  });

  app.post(base+'/:id/:action',authRequired,(req,res)=>{
    const {pid,u,org}=scope(req);
    const {id,action}=req.params, body=req.body||{}, now=new Date().toISOString();
    const state=transaction(()=>{
      const order=db.prepare('SELECT * FROM site_orders WHERE id=? AND project_id=?').get(id,pid) as any;
      check(order && (order.owner===org || (order.receiver===u.user_id && action==='receive')),'Order unavailable',404);
      check(body.version===order.version,'Order changed. Refresh first.',409);
      if(action==='accept'||action==='receive'){
        const report=reconcileWarehouse(String(order.owner),u.user_id);
        check(!report.issues.length,'Warehouse delivery and reservation records disagree. Ask the administrator to review.',409);
      }
      const lines:Line[]=JSON.parse(order.lines);
      if (action==='accept' || action==='reject') {
        check(warehouse(u.role),'Warehouse approval required',403);
        check(order.state==='Requested','Order already processed',409);
        const accept=action==='accept';
        if (accept) for (const l of lines) {
          transferItems(pid,l,org);
          const item=db.prepare(`SELECT ROUND(current_stock-COALESCE((SELECT SUM(quantity) FROM site_reservations
            WHERE item_id=i.id),0),3) available FROM warehouse_stock i WHERE id=? AND owner=? AND unit IS ? AND material=?`)
            .get(l.id,org,l.unit,l.material);
          check(item && Number(item.available)>=l.requested,'Check stock and units for '+l.material,409);
          db.prepare('INSERT INTO site_reservations VALUES(?,?,?)').run(id,l.id,l.requested);
        }
        const reason=clean(body.note);
        check(accept || reason,'Enter a rejection reason');
        const next=accept?'Accepted':'Rejected';
        db.prepare('UPDATE site_orders SET state=?,accepted_by=?,warehouse_name=?,accepted_at=?,reason=?,version=version+1 WHERE id=?')
          .run(next,u.user_id,u.name,now,reason,id);
        return next;
      }
      check(['Accepted','Partial'].includes(order.state),'Order is not awaiting delivery',409);
      if (action==='close') {
        check(warehouse(u.role),'Warehouse approval required',403);
        const reason=clean(body.note);
        check(reason,'Enter a reason for closing the balance');
        db.prepare('DELETE FROM site_reservations WHERE order_id=?').run(id);
        db.prepare("UPDATE site_orders SET state='Closed',reason=?,version=version+1 WHERE id=?").run(reason,id);
        return 'Closed';
      }
      check(action==='receive' && u.user_id===order.receiver && u.role==='Worker','Assigned employee only',403);
      const {quantities,signature}=body;
      check(Array.isArray(quantities) && quantities.length===lines.length,'Check every line');
      check(Array.isArray(signature) && signature.length>0 && signature.length<=100 &&
        signature.every(s=>Array.isArray(s) && s.length<=1500 && s.every(p=>Array.isArray(p) && p.length===2 &&
          p.every(n=>Number.isInteger(n) && n>=0 && n<=1000))) &&
        signature.some(s=>s.length>=3 && s.some((p:number[])=>Math.hypot(p[0]-s[0][0],p[1]-s[0][1])>10)),'Draw your signature');
      const receipt=randomUUID();
      let total=0;
      lines.forEach((l,i)=>{
        const q=quantities[i];
        check(q?.id===l.id && q.checked===true && valid(q.quantity) && q.quantity<=round(l.requested-l.received),'Check each delivered quantity');
        if (!q.quantity) return;
        total+=q.quantity;
        const change=db.prepare(`UPDATE warehouse_stock SET current_stock=ROUND(current_stock-?,9),last_updated=?
          WHERE id=? AND owner=? AND ROUND(current_stock,9)>=?`).run(q.quantity,now,l.id,order.owner,q.quantity);
        check(change.changes===1,'Stock changed. Contact the warehouse.',409);
        const posting=randomUUID();
        db.prepare(`INSERT INTO warehouse_ledger (id,owner,item_id,project_id,job_ref,order_id,receipt_id,quantity,unit_cost,currency,actor,posted)
          SELECT ?,owner,id,?,?,?,?,?,unit_cost,currency,?,? FROM warehouse_stock WHERE id=?`)
          .run(posting,pid,order.job_ref,id,receipt,-q.quantity,u.user_id,now,l.id);
        creditProject(pid,l,q.quantity,order.owner,order.destination,id,receipt,u.name,now,posting);
        l.received=round(l.received+q.quantity);
        db.prepare('UPDATE site_reservations SET quantity=? WHERE order_id=? AND item_id=?').run(round(l.requested-l.received),id,l.id);
      });
      check(total>0,'Enter a delivered quantity');
      const next=lines.every(l=>l.received===l.requested)?'Delivered':'Partial';
      if(next==='Delivered') db.prepare('DELETE FROM site_reservations WHERE order_id=?').run(id);
      db.prepare('INSERT INTO site_receipts VALUES(?,?,?,?,?,?,?,?)').run(receipt,id,u.user_id,u.name,now,
        JSON.stringify(quantities.map(q=>q.quantity)),JSON.stringify(signature),clean(body.note));
      db.prepare('UPDATE site_orders SET lines=?,state=?,version=version+1 WHERE id=?').run(JSON.stringify(lines),next,id);
      return next;
    });
    writeAudit(u.user_id,'site_orders',id,pid,action,null,{state});
    res.json({id,state});
  });
}
