import type { Express } from 'express';
import multer from 'multer';
import { createHash, randomUUID } from 'node:crypto';
import { db } from '../db/connection';
import { authRequired, canEdit } from '../middleware/auth';
import { hashPassword } from '../middleware/rateLimit';
import { extractXlsxTextFromBuffer, normaliseHeader } from '../services/documentParserService';
import { canAccessWorker } from '../services/workforceService';
import { writeAudit } from '../services/auditService';
import { check, transaction, warehouse, owner, project, InputError } from './siteStores';

function readRows(file:Express.Multer.File) {
  if (/\.xlsx$/i.test(file.originalname)) {
    try { return extractXlsxTextFromBuffer(file.buffer,true).split('\n').map(r=>r.split('\t')); }
    catch { throw new InputError('Use one Excel worksheet with values only or save as CSV.'); }
  }
  return readCsv(file.buffer.toString('utf8'));
}
export function readCsv(input:string){
  const raw=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  check(!raw.includes('\u0000') && !raw.includes('\uFFFD'),'Use UTF-8 CSV or Excel');
  const first=raw.split('\n',1)[0], separator=first.includes('\t')?'\t':first.includes(';')?';':',';
  const rows:string[][]=[];
  let row:string[]=[],field='',quoted=false;
  for(let i=0;i<=raw.length;i++){
    const c=raw[i]??'\n';
    if(c==='"'){
      if(quoted && raw[i+1]==='"'){field+='"'; i++;}
      else quoted=!quoted;
    } else if(!quoted && (c===separator || c==='\n')){
      row.push(field.trim());field='';
      check(row.length<=50,'Too many columns');
      if(c==='\n'){if(row.some(Boolean)) rows.push(row);row=[];}
    } else field+=c;
  }
  check(!quoted,'Unclosed quote in CSV');
  return rows;
}
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1,fields:4}});
const workerCols=['employee_id','name','trade','employment_type','nationality','phone','email','site'];
const stockCols=['sku','material','unit','category','storage_location','current_stock','min_stock_level','unit_cost','currency','original_stock'];

export function registerLists(app:Express){
  app.post(['/api/projects/:pid/employee-list','/api/warehouse/stock-list','/api/projects/:pid/site-stock-list'],authRequired,upload.single('file'),(req,res)=>{
    const employees=req.path.endsWith('/employee-list'), u=req.user!, org=owner(req);
    const siteStock=req.path.endsWith('/site-stock-list');
    const pid=employees||siteStock?project(req):'';
    check(employees ? ['Admin','ProjectManager'].includes(u.role) && canEdit(u,'workers') : warehouse(u.role),'Import access denied',403);
    check(req.file,'Choose an Excel or CSV file');
    const [header,...rows]=readRows(req.file);
    check(rows.length>0 && rows.length<=2000,'Upload 1–2,000 rows');
    const cols=employees?workerCols:siteStock?stockCols.filter(k=>k!=='currency'):stockCols, key=cols[0];
    const aliases:Record<string,string[]>=employees
      ? {employee_id:['Employee Code','Employee Number'],name:['Full Name','Employee Name'],trade:['Job Title'],phone:['Mobile Number'],email:['Work Email']}
      : {sku:['Item Code','Stock Code'],material:['Description','Item Name'],current_stock:['On Hand','Quantity','Qty'],unit:['UOM'],storage_location:['Bin','Location'],min_stock_level:['Reorder Level'],unit_cost:['Unit Price']};
    const fields=header.map(h=>cols.find(c=>[c,...(aliases[c]||[])].some(label=>normaliseHeader(label)===normaliseHeader(h))));
    check(fields.every(Boolean) && fields.includes(key) && new Set(fields).size===fields.length,'Check the column headings against the template');
    const seen=new Set<string>(), now=new Date().toISOString();
    const table=employees?'workers':siteStock?'inventory_items':'warehouse_stock', scope=employees||siteStock?'project_id':'owner';
    const find=db.prepare('SELECT * FROM '+table+' WHERE '+scope+'=? AND trim('+key+')=? COLLATE NOCASE');
    const changes=rows.map((row,index)=>{
      const line='Row '+(index+2)+' – ';
      check(row.length<=fields.length && row.every(v=>v.length<=200),line+'check columns or field length');
      const data:any={};
      row.forEach((v,i)=>{if(v.trim())data[fields[i]!]=v.trim();});
      const code=data[key];
      check(code && !seen.has(code.toLowerCase()),line+'missing or duplicate '+key);
      seen.add(code.toLowerCase());
      const matches=find.all(employees||siteStock?pid:org,code) as any[];
      check(matches.length<=1,line+'ambiguous '+key);
      const old=matches[0];
      if(employees){
        if(old) check(canAccessWorker(u,old,'edit') && (!org || !old.company_id || old.company_id===org),line+'employee unavailable',403);
        check(old || data.name,line+'name required');
        if(data.email) check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email),line+'invalid email');
        if(data.site){
          const sites=db.prepare("SELECT id FROM sites WHERE project_id=? AND name=? COLLATE NOCASE AND status='Active'").all(pid,data.site);
          check(sites.length===1,line+'use a unique active site name');
          data.site_id=sites[0].id;
          delete data.site;
        }
      } else {
        if(data.original_stock!==undefined){
          check(old&&Number(data.original_stock)===old.current_stock,line+'stock changed or SKU edited. Export again or add a new row without original_stock.',409);
          delete data.original_stock;
        }
        check(old || (data.material && data.unit),line+'material and unit required');
        for(const k of ['current_stock','min_stock_level','unit_cost']) if(data[k]!==undefined){
          check((k==='unit_cost'?/^\d+(\.\d{1,6})?$/:/^\d+(\.\d{1,3})?$/).test(data[k]) && Number(data[k])<=1e9,line+'invalid '+k);
          data[k]=Number(data[k]);
        }
        if(data.currency) {
          data.currency=data.currency.toUpperCase();
          check(/^[A-Z]{3}$/.test(data.currency),line+'use a three-letter currency');
        }
        if(old){
          check((!data.unit || data.unit===old.unit) && (!data.currency || data.currency===old.currency),line+'use a new SKU to change unit or currency');
          const reserved=siteStock?{qty:0}:db.prepare('SELECT ROUND(SUM(quantity),3) qty FROM site_reservations WHERE item_id=?').get(old.id) as any;
          check((data.current_stock??old.current_stock)>=Number(reserved.qty),line+'stock is reserved for jobs');
          check(!reserved.qty || !data.material || data.material===old.material,line+'material reserved for jobs');
        }
      }
      if(old) delete data[key];
      const values=Object.fromEntries(Object.entries(data).filter(([k,v])=>v!==old?.[k])) as Record<string,any>;
      return {code,old,values,action:!old?'Add':Object.keys(values).length?'Update':'Unchanged'};
    });
    const token=createHash('sha256').update(JSON.stringify([table,pid,org,changes])).digest('hex');
    const preview=changes.map(({code,old,values,action})=>({code,action,fields:Object.entries(values).map(([k,v])=>
      k+': '+(old?.[k]!=null?old[k]+' → ':'')+v).join(' · ')}));
    if(!req.body.confirm){res.json({token,preview,fields});return;}
    check(req.body.confirm===token,'Records changed. Preview the file again.',409);
    transaction(()=>{
      for(const {old,values,action} of changes){
        if(action==='Unchanged') continue;
        const id=old?.id||randomUUID();
        if(!employees) values.last_updated=now;
        if(!old) Object.assign(values,employees?{id,project_id:pid,company_id:org||null,created_at:now}:siteStock?{id,project_id:pid,created_at:now}:{id,owner:org});
        const columns=Object.keys(values);
        if(old) db.prepare('UPDATE '+table+' SET '+columns.map(k=>k+'=?').join(',')+' WHERE id=?').run(...Object.values(values),id);
        else db.prepare('INSERT INTO '+table+' ('+columns.join(',')+') VALUES ('+columns.map(()=>'?').join(',')+')').run(...Object.values(values));
        if(!employees && values.current_stock!==undefined){
          const delta=Number((values.current_stock-(old?.current_stock||0)).toFixed(3));
          if(delta && siteStock) db.prepare(`INSERT INTO stock_movements
            (id,project_id,inventory_item_id,movement_type,quantity,unit_cost,notes,created_by,created_at)
            SELECT ?,project_id,id,'Adjustment',?,unit_cost,'Physical stock count',?,? FROM inventory_items WHERE id=?`)
            .run(randomUUID(),delta,u.user_id,now,id);
          else if(delta) db.prepare(`INSERT INTO warehouse_ledger(id,owner,item_id,job_ref,quantity,unit_cost,currency,actor,posted)
            SELECT ?,owner,id,'Stock count',?,unit_cost,currency,?,? FROM warehouse_stock WHERE id=?`)
            .run(randomUUID(),delta,u.user_id,now,id);
        }
      }
    });
    const count=changes.filter(c=>c.action!=='Unchanged').length;
    writeAudit(u.user_id,table,token,pid,'list_upload',null,{count});
    res.json({count});
  });

  app.post('/api/projects/:pid/mobile-login/:wid',authRequired,(req,res)=>{
    const pid=project(req),u=req.user!,org=owner(req);
    const w=db.prepare("SELECT * FROM workers WHERE project_id=? AND id=? AND status='Active'").get(pid,req.params.wid) as any;
    check(w && !w.user_id && ['Admin','ProjectManager'].includes(u.role) && canAccessWorker(u,w,'edit') &&
      (!org || w.company_id===org),'Employee unavailable or already linked',403);
    const {username,password}=req.body||{};
    check(typeof username==='string' && username.trim() && typeof password==='string' && password.length>=12,'Enter a username and at least 12 password characters');
    check(!db.prepare('SELECT id FROM users WHERE username=? COLLATE NOCASE').get(username.trim()),'Username already in use',409);
    const id=randomUUID();
    transaction(()=>{
      db.prepare(`INSERT INTO users(id,username,name,role,password_hash,company_id,worker_id,status,must_change_password,created_at)
        VALUES(?,?,?,'Worker',?,?,?,'Active',1,?)`).run(id,username.trim(),w.name,hashPassword(password),w.company_id,w.id,new Date().toISOString());
      db.prepare("INSERT INTO project_memberships(user_id,project_id,access_role,active) VALUES(?,?,'Worker',1)").run(id,pid);
      db.prepare('UPDATE workers SET user_id=? WHERE id=?').run(id,w.id);
    });
    writeAudit(u.user_id,'workers',w.id,pid,'mobile_account',null,{id});
    res.json({ok:true});
  });
}
