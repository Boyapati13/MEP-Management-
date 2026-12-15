import type { Express, Request } from 'express';
import { randomUUID } from 'node:crypto';
import { db } from '../db/connection';
import { authRequired, hasProjectAccess } from '../middleware/auth';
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
    res.json({items,journal:journal.filter(visible),queue:queue.filter(visible)});
  });
  app.post('/api/warehouse/receive',authRequired,(req,res)=>{
    const org=owner(req), u=req.user!, {id,quantity,reference}=req.body||{};
    check(warehouse(u.role),'Warehouse access required',403);
    check(valid(quantity) && quantity>0 && clean(reference) && typeof id==='string','Enter quantity and delivery reference');
    const now=new Date().toISOString();
    transaction(()=>{
      check(!db.prepare('SELECT id FROM warehouse_ledger WHERE owner=? AND item_id=? AND job_ref=? AND project_id IS NULL').get(org,id,clean(reference)),'Reference already used for this item',409);
      check(db.prepare('UPDATE warehouse_stock SET current_stock=ROUND(current_stock+?,3),last_updated=? WHERE owner=? AND id=?')
        .run(quantity,now,org,id).changes===1,'Unknown material');
      db.prepare(`INSERT INTO warehouse_ledger(id,owner,item_id,job_ref,quantity,unit_cost,currency,actor,posted)
        SELECT ?,owner,id,?,?,unit_cost,currency,?,? FROM warehouse_stock WHERE id=?`)
        .run(randomUUID(),clean(reference),quantity,u.user_id,now,id);
    });
    writeAudit(u.user_id,'warehouse_stock',id,'','receive',null,{quantity});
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
    const id=randomUUID(), now=new Date().toISOString();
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
    db.prepare(`INSERT INTO site_orders(owner,job_ref,id,project_id,destination,requester,requested_by,receiver,recipient,state,lines,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,'Requested',?,?)`).run(org,clean(body.job_ref)||pid,id,pid,destination,u.user_id,u.name,receiver,person.name,JSON.stringify(lines),now);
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
      const lines:Line[]=JSON.parse(order.lines);
      if (action==='accept' || action==='reject') {
        check(warehouse(u.role),'Warehouse approval required',403);
        check(order.state==='Requested','Order already processed',409);
        const accept=action==='accept';
        if (accept) for (const l of lines) {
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
        db.prepare(`INSERT INTO warehouse_ledger (id,owner,item_id,project_id,job_ref,order_id,receipt_id,quantity,unit_cost,currency,actor,posted)
          SELECT ?,owner,id,?,?,?,?,?,unit_cost,currency,?,? FROM warehouse_stock WHERE id=?`)
          .run(randomUUID(),pid,order.job_ref,id,receipt,-q.quantity,u.user_id,now,l.id);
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
