import { Express } from 'express';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import multer from 'multer';
import { extractXlsxTextFromBuffer, normaliseHeader } from '../services/documentParserService';
import { writeAudit } from '../services/auditService';

const upload = multer({storage: multer.memoryStorage(), limits:{fileSize: 5 * 1024 * 1024, files: 1}});
const fields = {
  employees: ['employee_id','name','trade','employment_type','nationality','phone','email'],
  inventory: ['sku','material','unit','storage_location','current_stock','min_stock_level','unit_cost'],
  boq: ['item_number','description','unit','tender_quantity','tender_rate','discipline','system','area']
} as const;
type Kind = keyof typeof fields;
function parseCsv(s: string): string[][] {
  const rows:string[][]=[]; let row:string[]=[]; let cell=''; let quoted=false;
  for(let i=0;i<s.length;i++){const c=s[i]; if(c==='"'){if(quoted && s[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
    else if(c===','&&!quoted){row.push(cell.trim());cell='';}
    else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&s[i+1]==='\n')i++;row.push(cell.trim());rows.push(row);row=[];cell='';}
    else cell+=c;
  }
  if(quoted)throw Error('Unclosed CSV quotation');
  if(cell||row.length){row.push(cell.trim());rows.push(row);} return rows;
}
export function registerSpreadsheetImportRoutes(app:Express,db:DatabaseSync,authRequired:any,hasProjectAccess:any){
 app.post('/api/spreadsheet-import/:kind',authRequired,upload.single('file'),(req,res)=>{
  const user=req.user!;const kind=req.params.kind as Kind;const project=String(req.body.project_id||'');
  if(!Object.prototype.hasOwnProperty.call(fields,kind)){res.status(400).json({error:'Unsupported import type'});return;}
  if(!['Admin','ProjectManager'].includes(user.role)||!project||!hasProjectAccess(user,project)){res.status(403).json({error:'Select an authorised project. Import requires administrator or project manager access.'});return;}
  if(!req.file){res.status(400).json({error:'Select a spreadsheet'});return;}
  let tx=false;
  try{
   const file=req.file;const name=file.originalname.toLowerCase();
   const rows=(name.endsWith('.xlsx')?extractXlsxTextFromBuffer(file.buffer).split(/\r?\n/).map(x=>x.split('\t')):name.endsWith('.csv')?parseCsv(file.buffer.toString('utf8').replace(/^\uFEFF/,'')):(()=>{throw Error('Use .xlsx or .csv');})()).filter(r=>r.some(v=>v.trim()));
   if(rows.length<2||rows.length>1001)throw Error('Spreadsheet must contain a header and 1–1000 data rows');
   const headers=rows[0].map(normaliseHeader);
   const expected=fields[kind];
   const required=kind==='employees'?expected.slice(0,2):kind==='inventory'?expected.slice(0,5):expected.slice(0,5);
   if(required.some(k=>!headers.includes(normaliseHeader(k)))||new Set(headers.filter(Boolean)).size!==headers.filter(Boolean).length)throw Error('Use the template headers; required columns: '+required.join(', '));
   const errors:string[]=[];const records:Record<string,string|number>[]=[];const seen=new Set<string>();
   const table=kind==='employees'?'workers':kind==='inventory'?'inventory_items':'boq_items';
   const key=expected[0];
   db.exec('BEGIN IMMEDIATE');tx=true;
   rows.slice(1).forEach((row,i)=>{
    const rec:Record<string,string|number>={};for(const col of expected)rec[col]=(row[headers.indexOf(normaliseHeader(col))]||'').trim();
    const label='Row '+(i+2)+': ';
    for(const col of required)if(rec[col]==='')errors.push(label+col+' is required');
    const identity=String(rec[key]).toLowerCase();
    if(seen.has(identity)||db.prepare('SELECT 1 FROM '+table+' WHERE project_id=? AND lower(trim('+key+'))=?').get(project,identity))errors.push(label+'duplicate '+key);
    seen.add(identity);
    const numbers=kind==='inventory'?['current_stock','min_stock_level','unit_cost']:kind==='boq'?['tender_quantity','tender_rate']:[];
    for(const col of numbers){const value=rec[col];const n=Number(value);if(!Number.isFinite(n)||n<0||(col==='tender_quantity'&&n<=0))errors.push(label+'invalid '+col);rec[col]=value===''?0:n;}
    if(kind==='employees'&&rec.employment_type&&!['Permanent','Contract','Daily','Temporary'].includes(String(rec.employment_type)))errors.push(label+'invalid employment_type');
    records.push(rec);
   });
   if(errors.length||req.body.confirm!=='true'){db.exec('ROLLBACK');tx=false;res.json({count:records.length,preview:records.slice(0,20),errors,imported:0});return;}
   const ids:string[]=[];const now=new Date().toISOString();
   for(const r of records){const id=crypto.randomUUID();ids.push(id);
    if(kind==='employees')db.prepare('INSERT INTO workers (id,project_id,company_id,employee_id,name,trade,employment_type,nationality,phone,email,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id,project,user.company_id||null,r.employee_id,r.name,r.trade||null,r.employment_type||'Permanent',r.nationality||null,r.phone||null,r.email||null,'Active',now);
    else if(kind==='inventory'){db.prepare('INSERT INTO inventory_items (id,project_id,sku,material,unit,storage_location,current_stock,min_stock_level,unit_cost,last_updated,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id,project,r.sku,r.material,r.unit,r.storage_location,r.current_stock,r.min_stock_level,r.unit_cost,now,now);
    if(Number(r.current_stock)>0)db.prepare("INSERT INTO stock_movements (id,project_id,inventory_item_id,movement_type,quantity,unit_cost,notes,created_by,created_at) VALUES (?,?,?,'IN_GRN',?,?,?,?,?)").run(crypto.randomUUID(),project,id,r.current_stock,r.unit_cost,'Spreadsheet opening stock',user.user_id,now);}
    else db.prepare('INSERT INTO boq_items (id,project_id,item_number,description,unit,tender_quantity,tender_rate,tender_amount,revised_quantity,discipline,system,area,imported_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,project,r.item_number,r.description,r.unit,r.tender_quantity,r.tender_rate,Number(r.tender_quantity)*Number(r.tender_rate),r.tender_quantity,r.discipline||null,r.system||null,r.area||null,now);
   }
   db.exec('COMMIT');tx=false;
   for(const id of ids)writeAudit(user.user_id,table,id,project,'spreadsheet_import');
   res.json({count:records.length,imported:records.length,errors:[]});
  }catch(e){if(tx)db.exec('ROLLBACK');res.status(400).json({error:e instanceof Error?e.message:'Import failed'});}
 });
}
