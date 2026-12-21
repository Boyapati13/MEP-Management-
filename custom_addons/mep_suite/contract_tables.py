"""Read explicit contract tables locally. Do not infer work or prices from prose."""
import csv
import re
from datetime import datetime, date
from decimal import Decimal
from io import BytesIO, StringIO
from zipfile import ZipFile
from werkzeug.exceptions import BadRequest

ALIASES = {
    'item': 'item|item no|item number|ref|code|boq item|no|id',
    'name': 'description|work description|item description|particulars|description of work|description of works',
    'unit': 'unit|uom|units|unit of measure',
    'qty': 'quantity|qty|tender quantity|q ty',
    'rate': 'rate|tender rate|unit rate|unit price|rate eur',
    'amount': 'amount|value|total|tender amount|total price|amount eur',
    'task': 'task|task name|activity|activity name|milestone|activity description|work package',
    'start': 'start|start date|planned start|commencement|baseline start',
    'end': 'finish|finish date|end|end date|due date|completion date|planned finish|deadline',
    'trade': 'trade|discipline',
    'ref': 'task id|activity id|task ref|unique id|wbs',
    'after': 'predecessor|predecessors|depends on|blocked by|dependencies',
}
HEADERS = {v:k for k,values in ALIASES.items() for v in values.split('|')}


def day(value):
    value=re.sub(r'^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+', '', value, flags=re.I)
    for fmt in ('%Y-%m-%d','%d/%m/%Y','%d/%m/%y','%d-%m-%Y','%d-%m-%y','%d.%m.%Y',
                '%d %b %Y','%d %B %Y','%d-%b-%y','%d-%b-%Y','%d %b %y'):
        try:
            return datetime.strptime(value,fmt).date().isoformat()
        except ValueError:
            pass
    return ''


def number(raw):
    value=raw.strip().replace('€','').strip()
    if not re.fullmatch(r'(?:\d{1,3}(?:,\d{3})+|\d{1,12})(?:\.\d{1,6})?',value):
        return ''
    return value.replace(',','')


def lines(text):
    for line in text.splitlines():
        if not line.strip():
            yield []
        elif '|' in line:
            yield [v.strip() for v in line.strip().strip('|').split('|')]
        elif '\t' in line:
            yield line.split('\t')
        else:
            yield re.split(r' {2,}',line.strip())


def programme(text):
    yield ['Task ID','Task','Start','Finish']
    pattern=r'(?m)^(\d{1,5})[ \n]+(.{1,450}?)\s*\d+(?:\.\d+)?\s*(?:days?|hrs?|hours?)\??\s+(?:[A-Za-z]{3}\s*)?(\d\d-\d\d-\d\d\b|\d\d-\d\d-\d\d)\s*(?:[A-Za-z]{3}\s*)?(\d\d-\d\d-\d\d)'
    for ref,title,start,end in re.findall(pattern,text,re.S):
        yield [ref,ref+' · '+' '.join(title.split()),start,end]


def tender(text,page):
    yield ['Item','Description','Unit','Quantity','Rate','Amount']
    pending=[]
    ref=''
    for line in text.splitlines():
        match=re.match(r'^(\d+(?:\.\d+)?)(?:\s+|$)(.*)',line.strip())
        if match:
            ref,line=match.groups()
            pending=[]
        if not ref:
            continue
        pending.append(line.strip())
        full=' '.join(pending).strip()
        detail=re.fullmatch(r'(.+?)\s+(L/S|No\.?|m|m2|m3|kg|years?)\s+([\d,.]+)(?:\s+([\d,.]+)\s+([\d,.]+)|\s+Rate Only)?',full,re.I)
        if detail:
            name,unit,qty,rate,amount=detail.groups()
            if full.lower().endswith('rate only'):
                name+=' (rate only)'
                qty='0'
            yield [f'P{page}-{ref}',name,unit,qty,rate,amount]
            ref=''
        elif re.fullmatch(r'Type [A-Z]\d* \d+',full):
            name,qty=full.rsplit(' ',1)
            yield [f'P{page}-{ref}',name,'',qty,'','']
            ref=''


def ocr(raw, page=None):
    import subprocess
    import os
    from PIL import Image, ImageOps
    def run(args,data):
        return subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                              env={'PATH':'/usr/bin:/bin','OMP_THREAD_LIMIT':'1','LANG':'C.UTF-8'},
                              timeout=20,check=True).stdout
    if page:
        raw=run(['pdftoppm','-f',str(page),'-l',str(page),'-scale-to','2600','-singlefile','-png','-'],raw)
    with Image.open(BytesIO(raw),formats=['JPEG','PNG']) as image:
        if image.width*image.height>25000000:
            raise BadRequest()
        image.thumbnail((2600,2600))
        data=BytesIO()
        ImageOps.exif_transpose(image).convert('L').save(data,format='PNG')
    return run(['tesseract','stdin','stdout','-l','eng','--psm','6','-c','preserve_interword_spaces=1'],data.getvalue()).decode('utf8')


def read(raw,ext,warnings):
    if ext in ('.png','.jpg','.jpeg'):
        warnings.append('OCR used. Check names, amounts, dates and row alignment.')
        yield from lines(ocr(raw))
        return
    if ext=='.pdf':
        from pypdf import PdfReader
        pdf=PdfReader(BytesIO(raw))
        if len(pdf.pages)>300:
            raise BadRequest()
        import time
        deadline=time.monotonic()+65
        scanned=0
        for i,page in enumerate(pdf.pages,1):
            plain=page.extract_text()
            yield ['__sheet__']
            if len(plain.strip())<28:
                if scanned>=25 or time.monotonic()>deadline:
                    warnings.append(f'OCR limit at page {i}. Split the document to process remaining scans.')
                    break
                scanned+=1
                warnings.append(f'Page {i}: OCR used. Check the extracted text and numbers.')
                yield from lines(ocr(raw,i))
            elif 'Task Name Duration Start Finish' in plain and 'Mode' in plain:
                yield from programme(plain)
            elif 'Item Description Den Qty Unit Price' in plain:
                yield from tender(plain,i)
            else:
                yield from lines(page.extract_text(extraction_mode='layout',layout_mode_space_vertically=False))
    elif ext in ('.docx','.xlsx'):
        with ZipFile(BytesIO(raw)) as archive:
            if sum(v.file_size for v in archive.infolist())>50000000:
                raise BadRequest()
        if ext=='.xlsx':
            import openpyxl
            book=openpyxl.load_workbook(BytesIO(raw),read_only=True,data_only=True,keep_links=False)
            for sheet in book.worksheets:
                if sheet.sheet_state!='visible':
                    continue
                yield ['__sheet__']
                if (sheet.max_column or 0)>200 or (sheet.max_row or 0)>30000:
                    raise BadRequest()
                yield from sheet.values
            book.close()
        else:
            from docx import Document
            doc=Document(BytesIO(raw))
            for p in doc.paragraphs:
                yield from lines(p.text)
            for table in doc.tables:
                yield ['__sheet__']
                for row in table.rows:
                    yield [c.text for c in row.cells]
    else:
        text=raw.decode('utf-8-sig')
        if ext=='.csv':
            delim=max([',',';','\t'],key=lambda d:text[:4096].count(d))
            yield from csv.reader(StringIO(text),delimiter=delim)
        else:
            yield from lines(text)


def parse(raw,ext):
    meta=[]
    result={'boq':[],'tasks':[],'warnings':[]}
    mode=None
    seen=set()
    for i,source in enumerate(read(raw,ext,result['warnings']),1):
        if i>30000:
            raise BadRequest()
        cells=[v.strftime('%Y-%m-%d') if isinstance(v,date) else str(v if v is not None else '').strip() for v in source]
        while cells and not cells[-1]:
            cells.pop()
        if not cells:
            continue
        if cells==['__sheet__']:
            mode=None
            continue
        keys=[HEADERS.get(re.sub(r'[^a-z0-9]+',' ',v.lower()).strip()) for v in cells]
        if 'qty' in keys and 'name' in keys:
            mode='boq'
        elif ('task' in keys or 'name' in keys) and ('start' in keys or 'end' in keys):
            mode='tasks'
        else:
            if len(cells)<=2 and not mode:
                meta.append(': '.join(cells))
            if not mode or len(cells)<2:
                continue
            row={k:v for k,v in zip(headers,cells) if k}
            if len(cells)>len(headers):
                result['warnings'].append(f'Row {i}: extra columns, check source.')
                continue
            if mode=='boq':
                if not row.get('name') or not row.get('item') or not number(row.get('qty','')):
                    result['warnings'].append(f'Row {i}: check BOQ reference, description or quantity.')
                    continue
                entry={k:row.get(k,'') for k in ('item','name','unit','trade')}
                for k in ('qty','rate','amount'):
                    entry[k]=number(row.get(k,''))
                if entry['rate'] and not row.get('amount'):
                    entry['amount']=str(round(Decimal(entry['qty'])*Decimal(entry['rate']),2))
                if entry['rate'] and entry['amount'] and abs(Decimal(entry['qty'])*Decimal(entry['rate'])-Decimal(entry['amount']))>Decimal('0.01'):
                    result['warnings'].append(f'Row {i}: check total against quantity and rate.')
                if not entry['rate'] or not entry['amount']:
                    result['warnings'].append(f'Row {i}: missing or unclear price. Verify before use.')
                identity=('boq',entry['item'].casefold())
            else:
                entry={'name':row.get('task') or row.get('name',''),'start':day(row.get('start','')),'end':day(row.get('end',''))}
                entry.update(ref=row.get('ref') or row.get('item',''),after=row.get('after',''))
                if not entry['name'] or not (entry['start'] or entry['end']):
                    result['warnings'].append(f'Row {i}: check task title or dates.')
                    continue
                if not entry['start'] or not entry['end']:
                    result['warnings'].append(f'Row {i}: incomplete schedule dates.')
                identity=('task',entry['ref'] or entry['name'].casefold(),entry['start'],entry['end'])
            if identity in seen:
                result['warnings'].append(f'Row {i}: repeated reference or task omitted.')
                continue
            seen.add(identity)
            if len(seen)>2000:
                raise BadRequest()
            result[mode].append(entry)
            continue
        headers=keys
    return '\n'.join(meta),result


def save_tables(env,project,payload,available,currency):
    import json
    import pytz
    from werkzeug.exceptions import Forbidden
    try:
        data=json.loads(payload)
    except ValueError as exc:
        raise BadRequest() from exc
    if not isinstance(data,dict):
        raise BadRequest()
    for key,model in [('boq','mep.boq.item'),('tasks','project.task')]:
        rows=data.get(key,[])
        if not isinstance(rows,list) or len(rows)>2000:
            raise BadRequest()
        if not rows:
            continue
        if key not in available or not env[model].has_access('create'):
            raise Forbidden()
        values=[]
        seen=set()
        for row in rows:
            if not isinstance(row,dict) or not all(isinstance(v,str) and len(v)<=2000 for v in row.values()):
                raise BadRequest()
            name=row.get('name','').strip()
            if not name:
                raise BadRequest()
            vals=dict(name=name,project_id=project.id)
            if key=='boq':
                ref=row.get('item','').strip()
                if not ref or not number(row.get('qty','')) or currency!=env.company.currency_id.name:
                    raise BadRequest()
                identity=ref.casefold()
                vals.update(item_number=ref,unit=row.get('unit',''),discipline=row.get('trade',''))
                for source,target in [('qty','tender_quantity'),('rate','tender_rate'),('amount','tender_amount')]:
                    if row.get(source):
                        value=number(row[source])
                        if not value:
                            raise BadRequest()
                        vals[target]=float(value)
                if not row.get('rate') or not row.get('amount'):
                    vals['notes']='Incomplete pricing in contract. Verify before commercial use.'
            else:
                start,end=row.get('start',''),row.get('end','')
                if not (start or end) or any(v and day(v)!=v for v in (start,end)) or (start and end and start>end):
                    raise BadRequest()
                identity=(row.get('ref') or name.casefold(),start,end)
                if start:
                    vals['fieldhub_planned_start']=start
                if end:
                    local=pytz.timezone(env.user.tz or 'UTC').localize(datetime.fromisoformat(end+'T17:00:00'))
                    vals['date_deadline']=local.astimezone(pytz.utc).replace(tzinfo=None)
            if identity in seen:
                raise BadRequest()
            seen.add(identity)
            values.append(vals)
        if key=='tasks':
            links=dependencies(rows)
            if links:
                project.write({'allow_task_dependencies':True})
        records=env[model].create(values)
        if key=='tasks':
            for index, parents in links.items():
                records[index].write({'depend_on_ids':[(4,records[p].id) for p in parents]})


def dependencies(rows):
    refs={}
    links={}
    for i,row in enumerate(rows):
        ref=row.get('ref','').strip().casefold()
        if ref:
            if ref in refs:
                raise BadRequest('Duplicate task ID')
            refs[ref]=i
    for i,row in enumerate(rows):
        for value in re.split('[,;]',row.get('after','')):
            value=value.strip().casefold()
            if not value:
                continue
            if value not in refs and value.endswith('fs'):
                value=value[:-2].strip()
            if value not in refs or refs[value]==i:
                raise BadRequest('Invalid predecessor')
            links.setdefault(i,set()).add(refs[value])
    remaining={i:set(v) for i,v in links.items()}
    while remaining:
        ready={i for i,v in remaining.items() if not v.intersection(remaining)}
        if not ready:
            raise BadRequest('Circular dependency')
        for i in ready:
            del remaining[i]
    return links
