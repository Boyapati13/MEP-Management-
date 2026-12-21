"""Session-only FieldHub endpoints. Never accept model names or ORM domains from clients."""
from odoo import http, fields
from odoo.addons.website.controllers.main import Website
from odoo.exceptions import AccessError, ValidationError
from odoo.http import request
from werkzeug.exceptions import BadRequest, Conflict, Forbidden, NotFound
from odoo.addons.orbit_bridge.duplicates import DuplicateEntry, reserve
from odoo.addons.orbit_bridge.controllers import VIEWS, scope as business_scope
from odoo.addons.orbit_bridge.operations import available as optional_views
from uuid import UUID
import base64
from datetime import date
from html import escape
from . import evidence
from .items import KINDS

class Landing(Website):
    @http.route()
    def index(self, **kw):
        return request.redirect('/fieldhub')

# FieldHub route -> model, explicit columns. Native ACLs and record rules still apply.
REGISTERS = {
    **{kind: ('mep.project.item','name project_id stage owner_id trade location start_date due_date notes' +
              {'selections':' allowance selected_cost currency_id','inspections':' outcome'}.get(kind,''))
       for kind in KINDS},
    'progress': ('project.project','name task_count closed_task_count date_start date'),
    'procurement-risk': ('purchase.order','name partner_id project_id date_planned receipt_status state'),
    'projectStock': ('stock.picking','name project_id location_id location_dest_id scheduled_date state'),
    'projectBills': ('account.move','name partner_id invoice_date amount_total currency_id payment_state state'),
    'shift-templates': ('resource.calendar','name hours_per_day tz'),
    'worker-assignments': ('mep.site','name project_id employee_ids radius'),
    'leave-approvals': ('hr.leave','employee_id holiday_status_id date_from date_to state'),
    'users': ('res.users','name login state'),
    'projects': ('project.project', 'name partner_id mep_client mep_status'),
    'tasks': ('project.task', 'name project_id state fieldhub_planned_start date_deadline user_ids depend_on_ids'),
    'updates': ('mep.dailylog', 'name project_id date stage weather crew notes'),
    'punchlist': ('mep.snag', 'name project_id stage location priority notes'),
    'rfis': ('mep.rfi', 'name project_id stage due_date notes'),
    'documents': ('mep.document', 'name project_id revision category date_added attachment_name'),
    'boq': ('mep.boq.item', 'name project_id item_number unit tender_quantity tender_rate tender_amount discipline installed_quantity claimed_quantity certified_quantity notes'),
    'change_orders': ('mep.change.order', 'name project_id number state notes'),
    'submittals': ('mep.submittal', 'name project_id stage notes'),
    'ncrs': ('mep.ncr', 'name project_id stage location due_date notes'),
    'risks': ('mep.risk', 'name project_id stage priority due_date notes'),
    'commissioning': ('mep.commissioning', 'name project_id stage location ready notes'),
    'handover': ('mep.handover', 'name project_id stage due_date document_id notes'),
    'site-instructions': ('mep.instruction', 'name project_id state notes'),
    'sites': ('mep.site', 'name project_id radius'),
    'warehouse': ('stock.warehouse', 'name code'),
    'inventory': ('stock.quant', 'product_id location_id quantity reserved_quantity product_uom_id'),
    'procurement': ('purchase.order', 'name project_id partner_id state date_order'),
    'workers': ('hr.employee', 'name department_id job_id'),
    'equipment': ('maintenance.equipment', 'name category_id'),
    'payroll': ('mep.period', 'name project_id start end state locked payslip_count'),
    'incidents': ('mep.incident', 'name project_id date location stage notes'),
    'reports': ('mep.workbook', 'name project_id source date_start date_end generated_at file_name'),
}
CREATE = set(KINDS) | {'projects','tasks','updates','punchlist','rfis','incidents','documents',
                       'ncrs','risks','commissioning','handover','submittals','site-instructions'}
COMMERCIAL = {'boq','change_orders','warehouse','inventory','procurement','payroll'}
ALIASES = {'attendance':'workforce'}
# Existing FieldHub screens own these workflows. Never register another copy.
EXISTING = {'people','orders','warehouses','projects','tasks','inventory','equipment'}


def business_views(env):
    views = {**VIEWS, **dict(optional_views(env))}
    views['attendance-exceptions']=('hr.attendance','employee_id check_in check_out worked_hours overtime_hours',
                                    ['|',('check_out','=',False),('overtime_hours','>',0)])
    return {ALIASES.get(k,k): spec for k,spec in views.items()
            if k not in EXISTING and spec[0] in env and business_scope(env,spec[0])}
ROLES = ('Admin','CommercialManager','ProjectManager','SiteEngineer','Worker','SiteSupervisor','SafetyOfficer','QAQC')


def scope():
    env = request.env
    user = env.user
    if user.share or not user.has_group('mep_core.group_member'):
        raise Forbidden()
    roles = [r for r in ROLES if env.ref('mep_core.group_'+r, raise_if_not_found=False)
             and user.has_group('mep_core.group_'+r)]
    available = {}
    for key, (model, columns) in REGISTERS.items():
        if key in ('users','shift-templates','leave-approvals','worker-assignments') and 'Admin' not in roles:
            continue
        if key in ('projectBills','projectStock','procurement-risk','selections') and not {'Admin','CommercialManager','ProjectManager'}.intersection(roles):
            continue
        if key in COMMERCIAL:
            allowed = {'Admin','CommercialManager'}
            if key != 'payroll':
                allowed.add('ProjectManager')
            if key in ('procurement','inventory'):
                allowed.add('SiteEngineer')
            if not allowed.intersection(roles):
                continue
        if model not in env or not env[model].has_access('read'):
            continue
        obj = env[model]
        permitted = obj.fields_get(columns.split()+['company_id'], attributes=['type'])
        if 'company_id' not in permitted or not set(columns.split()).issubset(permitted):
            continue
        available[key] = dict(model=model, columns=columns.split(), create=key in CREATE and obj.has_access('create'))
    for key, (model, columns, _) in business_views(env).items():
        if key not in ('workforce','leave','timesheets','expenses') and 'Admin' not in roles:
            continue
        obj = env[model]
        if not obj.has_access('read'):
            continue
        names = columns.split()
        if not set(names).issubset(obj.fields_get(names, attributes=['type'])):
            continue
        available[key] = dict(model=model,columns=names,create=False,business=True)
    return roles, available


def reply(data):
    return request.make_json_response(data, headers=[('Cache-Control','private, no-store')])


def project_id(value):
    if not value:
        return None
    if not str(value).isdigit():
        raise BadRequest()
    env = request.env
    project = env['project.project'].search([('id','=',int(value)),('company_id','=',env.company.id)],limit=1)
    if not project:
        raise NotFound()
    return project.id


class Data(http.Controller):
    @http.route('/fieldhub/offline.js',type='http',auth='public',methods=['GET'])
    def offline_script(self,**kw):
        from pathlib import Path
        return request.make_response(Path(__file__).with_name('offline.js').read_bytes(),
            headers=[('Content-Type','application/javascript'),('Cache-Control','no-cache'),
                     ('Service-Worker-Allowed','/fieldhub')])

    @http.route('/fieldhub/api/project-history',type='http',auth='user',methods=['GET'])
    def history(self,project='',**kw):
        _, registers=scope()
        pid=project_id(project)
        if not pid or 'projects' not in registers:
            raise Forbidden()
        from odoo.tools import html2plaintext
        env=request.env
        messages=env['mail.message'].search([('model','=','project.project'),('res_id','=',pid)],
                                             order='id desc',limit=100)
        return reply([dict(id=m.id,author=m.author_id.display_name,date=m.date,
                           text=html2plaintext(m.body or '')[:2000] or m.subject or m.message_type)
                      for m in messages])

    @http.route('/fieldhub/api/clock',type='http',auth='user',methods=['GET','POST'],csrf=True)
    def clock(self,mode='',**kw):
        from odoo.addons.mep_mobile_bridge.controllers.api import Bridge, ROLES
        roles, registers=scope()
        if len(roles)!=1 or 'attendance' not in ROLES.get(roles[0],{}).get('edit',[]) or 'sites' not in registers:
            raise Forbidden()
        env=request.env
        employee=env.user.employee_id
        if not employee or employee.company_id!=env.company:
            return reply(dict(sites=[],employee=False))
        sites=env['mep.site'].search([('company_id','=',env.company.id),('employee_ids','in',[employee.id])])
        if request.httprequest.method=='GET':
            return reply(dict(employee=employee.name,sites=sites.read(['name','project_id'])))
        if mode not in ('in','out'):
            raise BadRequest()
        try:
            site=sites.filtered(lambda s:s.id==int(kw['site_id']))
            if not site or not -90<=float(kw['lat'])<=90 or not -180<=float(kw['lng'])<=180:
                raise BadRequest()
            if mode=='out':
                opened=env['hr.attendance'].sudo().search([('employee_id','=',employee.id),('check_out','=',False)],limit=1)
                if opened.mep_site_id!=site:
                    raise BadRequest()
            return Bridge()._punch('gps-punch-'+mode,dict(kw,project_id=site.project_id.id))
        except (ValueError,TypeError,KeyError,ValidationError) as exc:
            raise BadRequest() from exc
        except AccessError as exc:
            raise Forbidden() from exc

    @http.route('/fieldhub/api/stage/<string:key>/<int:rid>',type='http',auth='user',methods=['POST'],csrf=True)
    def stage(self,key,rid,stage='',**kw):
        _, registers=scope()
        if key not in registers or key not in CREATE or 'stage' not in registers[key]['columns']:
            raise Forbidden()
        if stage not in ('open','review','done'):
            raise BadRequest()
        env=request.env
        domain=[('id','=',rid),('company_id','=',env.company.id)]
        if key in KINDS:
            domain.append(('kind','=',key))
        row=env[REGISTERS[key][0]].search(domain,limit=1)
        if not row or not row.has_access('write'):
            raise Forbidden()
        if row.stage!=stage:
            try:
                row.write({'stage':stage})
            except ValidationError as exc:
                raise BadRequest() from exc
        return reply({'stage':row.stage})

    @http.route('/fieldhub/api/snags/report', type='http', auth='user', methods=['GET'])
    def snag_report(self, project='', snag='', **kw):
        _, registers = scope()
        if 'punchlist' not in registers:
            raise Forbidden()
        env = request.env
        domain = [('company_id','=',env.company.id)]
        if project:
            domain.append(('project_id','=',project_id(project)))
        if snag and snag.isdecimal():
            domain.append(('id','=',int(snag)))
        elif not project or snag:
            raise BadRequest()
        rows = env['mep.snag'].search(domain,order='id')
        if not rows:
            raise NotFound()
        return request.make_response(evidence.report(rows,env.company.fieldhub_brand or env.company.name),
            headers=[('Content-Type','application/pdf'),('Cache-Control','private, no-store'),
                     ('Content-Disposition','attachment; filename="FieldHub-snags.pdf"')])

    @http.route('/fieldhub/api/contract',type='http',auth='user',methods=['POST'],csrf=True)
    def contract(self, **kw):
        _, registers = scope()
        if not registers.get('projects',{}).get('create'):
            raise Forbidden()
        uploads=request.httprequest.files.getlist('contract')
        if not 1<=len(uploads)<=5:
            raise BadRequest()
        result=evidence.extract(uploads[0])
        for upload in uploads[1:]:
            extra=evidence.extract(upload)
            for key,values in extra.pop('tables').items():
                result['tables'][key].extend(values)
            for key,value in extra.items():
                if key in result and result[key]!=value:
                    result['tables']['warnings'].append('Conflicting '+key+' in supporting file. Review first file value.')
                else:
                    result[key]=value
        for key,fn in [('start',min),('end',max)]:
            dates=[r[key] for r in result['tables']['tasks'] if r[key]]
            if dates and not result.get(key+'_date'):
                result[key+'_date']=fn(dates)
                result['tables']['warnings'].append('Project '+key+' date taken from schedule.')
        return reply(result)

    @http.route('/fieldhub/api/project-customers', type='http', auth='user', methods=['GET'])
    def customers(self, q='', **kw):
        _, registers = scope()
        if not registers.get('projects', {}).get('create'):
            raise Forbidden()
        env = request.env
        domain = [('company_id', 'in', [False, env.company.id])]
        if q.strip():
            domain.append(('display_name', 'ilike', q.strip()[:100]))
        return reply(env['res.partner'].search_read(domain, ['display_name'], limit=40, order='name,id'))

    @http.route('/fieldhub/api/workspace', type='http', auth='user', methods=['GET'])
    def workspace(self, project='', **kw):
        roles, available = scope()
        env = request.env
        pid = project_id(project)
        domain = [('company_id','=',env.company.id)]
        if pid:
            domain.append(('project_id','=',pid))
        tasks = env['project.task']
        stats = {}
        if 'tasks' in available:
            base = domain + [('project_id','!=',False),('state','!=','1_canceled')]
            active = base + [('state','!=','1_done')]
            stats = dict(open=tasks.search_count(active),
                         done=tasks.search_count(base+[('state','=','1_done')]),
                         overdue=tasks.search_count(active+[('date_deadline','<',fields.Datetime.now())]),
                         mine=tasks.search_count(active+[('user_ids','in',[env.uid])]))
        return reply(dict(syncOwner=f'{env.cr.dbname}/{env.company.id}/{env.uid}',company=env.company.name, brand=env.company.fieldhub_brand, companyId=env.company.id,
                          user=env.user.name, uid=env.uid, roles=roles, registers=available, stats=stats,
                          projects=env['project.project'].search_read([('company_id','=',env.company.id)],['name'],order='name,id') if 'projects' in available else [],
                          currency=env.company.currency_id.name, budgetAllowed='mep_budget' in env['project.project'].fields_get(['mep_budget']),
                          csrf=request.csrf_token(), maintenance=env.user.has_group('base.group_system')))

    @http.route('/fieldhub/api/register/<string:key>', type='http', auth='user', methods=['GET'])
    def rows(self, key, project='', page='0', q='', task_filter='', **kw):
        roles, available = scope()
        if key not in available:
            raise Forbidden()
        env = request.env
        columns = available[key]['columns']
        if available[key].get('business'):
            model, _, restrictions = business_views(env)[key]
            obj = env[model]
            domain = business_scope(env,model) + list(restrictions)
            if 'Admin' not in roles:
                # Self-service is more restrictive than some native management ACLs.
                domain.append(('employee_id.user_id','=',env.uid))
        else:
            obj = env[REGISTERS[key][0]]
            domain = [('company_id','=',env.company.id)]
        pid = project_id(project)
        if key in KINDS:
            domain.append(('kind','=',key))
        if key=='progress' and pid:
            domain.append(('id','=',pid))
        if key=='projectBills':
            domain.extend([('move_type','in',['in_invoice','in_refund']),
                           ('invoice_line_ids.purchase_line_id.order_id.project_id','=' if pid else '!=',pid or False)])
        if key=='projectStock':
            domain.append(('project_id','!=',False))
        if key=='procurement-risk':
            domain.extend([('state','in',['purchase','done']),('receipt_status','!=','full'),
                           ('date_planned','<',fields.Datetime.now())])
        if key=='leave-approvals':
            domain.append(('state','in',['confirm','validate1']))
        if pid and 'project_id' in columns:
            domain.append(('project_id','=',pid))
        if key == 'inventory':
            domain.append(('location_id.usage','=','internal'))
        if key == 'tasks':
            domain += [('project_id','!=',False),('state','!=','1_canceled')]
            if task_filter in ('mine','overdue','open'):
                domain.append(('state','!=','1_done'))
            if task_filter == 'done':
                domain.append(('state','=','1_done'))
            if task_filter == 'mine':
                domain.append(('user_ids','in',[env.uid]))
            if task_filter == 'overdue':
                domain.append(('date_deadline','<',fields.Datetime.now()))
        if q.strip():
            domain.append(('product_id.display_name' if key=='inventory' else 'display_name','ilike',q.strip()[:120]))
        if not page.isdigit() or len(page)>6:
            raise BadRequest()
        rows = obj.search_read(domain, columns, limit=100, offset=int(page)*100, order='id desc')
        if key in CREATE and 'stage' in columns:
            for row in rows:
                row['can_stage']=obj.browse(row['id']).has_access('write')
        if key in ('punchlist','field-notes','inspections'):
            photos = {r['id'] for r in obj.with_context(bin_size=True).browse([r['id'] for r in rows]).read(['photo']) if r['photo']}
            for row in rows:
                row['has_photo']=row['id'] in photos
        if key=='tasks':
            parents=obj.search_read([('id','in',list({i for r in rows for i in r['depend_on_ids']})),
                                     ('company_id','=',env.company.id)],['name','state'])
            names={p['id']:p['name'] for p in parents}
            finished={p['id'] for p in parents if p['state'] in ('1_done','1_canceled')}
            for row in rows:
                row['predecessors']=', '.join(names.get(i,'Restricted') for i in row['depend_on_ids'])
                row['can_complete'] = (
                    set(row['depend_on_ids']).issubset(finished)
                    and
                    row['state'] not in ('1_done','1_canceled','04_waiting_normal')
                    and (env.uid in row['user_ids'] or bool({'Admin','ProjectManager'}.intersection(roles)))
                    and obj.browse(row['id']).has_access('write')
                )
                if row['date_deadline']:
                    row['date_deadline']=fields.Datetime.context_timestamp(obj,fields.Datetime.to_datetime(row['date_deadline'])).date().isoformat()
        return reply(dict(rows=rows, total=obj.search_count(domain)))

    @http.route('/fieldhub/api/create/<string:key>',type='http',auth='user',methods=['POST'],csrf=True)
    def create(self,key,name='',project='',notes='',detail='',due='',start='',submission='',customer='',**kw):
        _, available = scope()
        if not available.get(key,{}).get('create'):
            raise Forbidden()
        env = request.env
        offline=kw.get('offline_owner')
        if offline and (offline!=f'{env.cr.dbname}/{env.company.id}/{env.uid}' or key not in {
                'punchlist','tasks','updates','rfis','incidents','inspections','field-notes','ncrs','risks','actions','decisions'}):
            raise Forbidden()
        try:
            token = UUID(submission)
        except ValueError as exc:
            raise BadRequest() from exc
        if token.version != 4:
            raise BadRequest()
        if not name.strip() or len(name)>200 or len(notes)>5000 or len(detail)>200:
            raise BadRequest()
        vals = {'name': name.strip()}
        attachments=[]
        if key=='projects':
            uploads=request.httprequest.files.getlist('contract')
            if len(uploads)>5:
                raise BadRequest()
            attachments=[evidence.contract_file(upload) for upload in uploads if upload]
            for source, field in [('start_date','date_start'),('end_date','date')]:
                if kw.get(source):
                    try:
                        vals[field] = date.fromisoformat(kw[source])
                    except ValueError as exc:
                        raise BadRequest() from exc
            if vals.get('date_start',date.min)>vals.get('date',date.max):
                raise BadRequest()
            lines = []
            for field, labels in evidence.LABELS.items():
                if field in ('name','client','start_date','end_date','budget','currency'):
                    continue
                value = kw.get(field,'').strip()
                if len(value)>2000:
                    raise BadRequest()
                if value:
                    lines.append('<p>'+labels.split('|')[0]+': '+escape(value)+'</p>')
            if lines:
                vals['description']=''.join(lines)
            if kw.get('budget'):
                import re
                if kw.get('currency')!=env.company.currency_id.name or not re.fullmatch(r'\d{1,12}(\.\d{1,2})?',kw['budget']):
                    raise BadRequest()
                vals['mep_budget']=float(kw['budget'])
            vals.update(company_id=env.company.id,mep_client=detail.strip(),mep_members=[(4,env.uid)])
            if customer:
                if detail.strip() or not customer.isdecimal() or len(customer)>10:
                    raise BadRequest()
                partner = env['res.partner'].search([
                    ('id','=',int(customer)), ('company_id','in',[False,env.company.id])
                ], limit=1)
                if not partner:
                    raise Forbidden()
                vals['partner_id'] = partner.id
            if not env.user.has_group('mep_core.group_Admin'):
                vals.pop('mep_members')
        else:
            pid = project_id(project)
            if not pid:
                raise BadRequest()
            vals['project_id']=pid
            if key in KINDS:
                vals.update(kind=key,trade=kw.get('trade','')[:200],location=detail[:200])
                if key=='inspections' and kw.get('outcome'):
                    if kw['outcome'] not in ('pass','fail','recheck'):
                        raise BadRequest()
                    vals['outcome']=kw['outcome']
                if key=='selections':
                    import re
                    for field in ('allowance','selected_cost'):
                        value=kw.get(field) or '0'
                        if not re.fullmatch(r'\d{1,12}(\.\d{1,2})?',value):
                            raise BadRequest()
                        vals[field]=float(value)
                if start:
                    try:
                        vals['start_date']=date.fromisoformat(start)
                    except ValueError as exc:
                        raise BadRequest() from exc
            if key=='documents':
                upload = request.httprequest.files.get('drawing')
                if not upload or not upload.filename.lower().endswith('.pdf'):
                    raise BadRequest()
                limit = 25 * 1024 * 1024
                raw = upload.read(limit+1)
                if len(raw)>limit or not raw.startswith(b'%PDF-') or b'%%EOF' not in raw[-1024:]:
                    raise BadRequest()
                vals.update(attachment_data=base64.b64encode(raw),
                            attachment_name=upload.filename.replace(chr(92),'/').split('/')[-1][:240],
                            date_added=fields.Date.context_today(env.user),revision=detail.strip())
            if key!='tasks':
                vals['notes']=notes
            if key=='incidents':
                vals['date']=fields.Date.context_today(env.user)
            if key in ('punchlist','incidents','commissioning','ncrs'):
                vals['location']=detail
            if key in ('punchlist','field-notes','inspections','risks'):
                image=request.httprequest.files.get('photo')
                if image and key!='risks':
                    vals['photo']=evidence.photo(image)
                if key in ('punchlist','risks') and kw.get('priority') in ('Low','Normal','High','Urgent'):
                    vals['priority']=kw['priority']
            if key=='updates':
                vals.update(date=fields.Date.context_today(env.user),weather=detail)
            if key=='tasks':
                vals['user_ids']=[(4,env.uid)]
                if start:
                    try:
                        vals['fieldhub_planned_start']=date.fromisoformat(start)
                        if due and date.fromisoformat(due)<vals['fieldhub_planned_start']:
                            raise BadRequest()
                    except ValueError as exc:
                        raise BadRequest() from exc
            if due and (key in KINDS or key in ('tasks','rfis','submittals','ncrs','risks','handover','site-instructions')):
                try:
                    day=date.fromisoformat(due)
                except ValueError as exc:
                    raise BadRequest() from exc
                if key=='tasks':
                    import pytz
                    from datetime import datetime, time
                    local=pytz.timezone(env.user.tz or 'UTC').localize(datetime.combine(day,time(17)))
                    vals['date_deadline']=local.astimezone(pytz.utc).replace(tzinfo=None)
                else:
                    vals['due_date']=day
        try:
            with env.cr.savepoint():
                if offline:
                    try:
                        reserve(env,'workspace_submission',{'reference':f'offline/{key}/{project}/{token}'})
                    except DuplicateEntry:
                        return reply({'synced':True,'replayed':True})
                reserve(env, 'workspace_submission', {'reference': str(token)})
                for attachment in attachments:
                    import hashlib
                    reserve(env,'contract_file',{'reference':hashlib.sha256(attachment[1]).hexdigest()})
                record=env[REGISTERS[key][0]].create(vals)
                record.check_access('read')
                for filename, raw, _ in attachments:
                    env['ir.attachment'].create(dict(name=filename,raw=raw,res_model='project.project',
                                                     res_id=record.id,public=False))
                if attachments and kw.get('tables'):
                    from .contract_tables import save_tables
                    save_tables(env,record,kw['tables'],available,kw.get('table_currency',''))
                if record.company_id != env.company:
                    raise AccessError('Company mismatch')
        except DuplicateEntry as exc:
            raise Conflict() from exc
        except (AccessError,ValidationError):
            raise Forbidden()
        return reply({'id':record.id})

    @http.route('/fieldhub/api/task/<int:task_id>/complete', type='http',
                auth='user', methods=['POST'], csrf=True)
    def complete(self, task_id, **kw):
        roles, available = scope()
        if 'tasks' not in available:
            raise Forbidden()
        env = request.env
        task = env['project.task'].search([
            ('id', '=', task_id), ('company_id', '=', env.company.id),
            ('project_id', '!=', False)
        ], limit=1)
        if not task:
            raise NotFound()
        if env.user not in task.user_ids and not {'Admin','ProjectManager'}.intersection(roles):
            raise Forbidden()
        if not task.has_access('write'):
            raise Forbidden()
        if task.depend_on_ids.filtered(lambda p:p.state not in ('1_done','1_canceled')):
            raise Conflict()
        if task.state == '1_canceled' or task.state == '04_waiting_normal':
            raise Conflict()
        if task.state != '1_done':
            task.write({'state': '1_done'})
        return reply({'id': task.id, 'state': task.state})
