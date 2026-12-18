import type {Express} from 'express';
import {createHash,randomBytes} from 'node:crypto';
import {authRequired} from '../middleware/auth';
import {db} from '../db/connection';
import {writeAudit} from '../services/auditService';
import {project,check,transaction} from './siteStores';

const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const fingerprint=(doc:any)=>hash(JSON.stringify([doc.revision,doc.attachment_name,doc.attachment_data,doc.published_at]));
const find=(pid:string,id:string)=>db.prepare("SELECT * FROM documents WHERE id=? AND project_id=? AND status='Approved' AND visibility IN ('Client','All')").get(id,pid) as any;
export function registerDrawingLinks(app:Express){
  db.exec('CREATE TABLE IF NOT EXISTS drawing_links(digest TEXT PRIMARY KEY,project_id TEXT,document_id TEXT,revision_hash TEXT,expires INTEGER,actor TEXT,UNIQUE(project_id,document_id))');
  app.post('/api/projects/:pid/drawing-links',authRequired,(req,res)=>{
    const pid=project(req),user=req.user!,{id,action,revision}=req.body||{};
    check(['Admin','ProjectManager'].includes(user.role),'Manager access required',403);
    check(typeof id==='string'&&id.length>0,'Choose a document');
    const remove=db.prepare('DELETE FROM drawing_links WHERE project_id=? AND document_id=?');
    if(action==='revoke'){
      remove.run(pid,id);
      writeAudit(user.user_id,'documents',id,pid,'revoke_link',null,{});
      res.json({ok:true});return;
    }
    const doc=find(pid,id);
    check(action==='share'&&doc&&String(doc.revision||'')===revision,'Select the current approved client-visible revision');
    check(/^data:(application\/pdf|image\/(png|jpeg));base64,/i.test(doc.attachment_data),'Only PDF, JPEG and PNG files can be shared');
    const token=randomBytes(32).toString('base64url'),expires=Date.now()+86400000;
    transaction(()=>{
      db.prepare('DELETE FROM drawing_links WHERE expires<=?').run(Date.now());
      remove.run(pid,id);
      db.prepare('INSERT INTO drawing_links VALUES(?,?,?,?,?,?)').run(hash(token),pid,id,fingerprint(doc),expires,user.user_id);
    });
    writeAudit(user.user_id,'documents',id,pid,'create_link',null,{expires,revision});
    res.set('Cache-Control','no-store').json({token,expires});
  });
  app.get('/api/shared-drawing/:token',(req,res)=>{
    res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; sandbox"});
    const link=db.prepare('SELECT * FROM drawing_links WHERE digest=? AND expires>?').get(hash(req.params.token),Date.now()) as any;
    const doc=link&&find(link.project_id,link.document_id);
    if(!doc||fingerprint(doc)!==link.revision_hash){res.status(404).send('This link is no longer available.');return;}
    const [mime,content]=doc.attachment_data.split(',');
    const ext=mime.toLowerCase().includes('pdf')?'pdf':mime.toLowerCase().includes('png')?'png':'jpg';
    res.attachment('drawing-'+String(doc.revision||'current').replace(/[^a-zA-Z0-9._-]/g,'_')+'.'+ext).send(Buffer.from(content,'base64'));
  });
}
