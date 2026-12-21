import base64
import csv
import re
from datetime import datetime
from io import BytesIO, StringIO
from pathlib import Path
from zipfile import ZipFile
from xml.sax.saxutils import escape

from lxml import etree
from PIL import Image, ImageOps
from PyPDF2 import PdfReader
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Image as Picture, Paragraph, Spacer, PageBreak
from werkzeug.exceptions import BadRequest


LABELS = {
    'name': 'Project name|Project title|Project|Name of project',
    'code': 'Project code|Project reference|Contract number|Contract no|Reference',
    'client': 'Client|Employer|Customer|Owner',
    'contractor': 'Main contractor|Contractor',
    'consultant': 'Consultant|Architect',
    'subcontractor': 'Subcontractor|Sub-contractor',
    'location': 'Site address|Location|Site location|Site',
    'city': 'City|Town',
    'country': 'Country',
    'contract_type': 'Contract type|Type of contract',
    'start_date': 'Start date|Commencement date|Date of commencement',
    'end_date': 'End date|Completion date|Date of completion',
    'scope': 'Scope of works|Scope of work|Description|Scope|Project description',
    'trades': 'Trades|Disciplines',
    'budget': 'Contract value|Budget|Contract amount|Contract sum',
    'currency': 'Currency',
}


def contract_file(upload):
    raw = upload.read(12*1024*1024+1)
    name = Path(upload.filename.replace('\\','/')).name
    ext = Path(name).suffix.lower()
    if not raw or len(raw)>12*1024*1024 or len(name)>200:
        raise BadRequest()
    if ext not in ('.pdf','.docx','.txt','.csv'):
        raise BadRequest()
    if ext == '.pdf' and not raw.startswith(b'%PDF-'):
        raise BadRequest()
    if ext == '.docx' and not raw.startswith(b'PK'):
        raise BadRequest()
    return name, raw, ext


def extract(upload):
    _, raw, ext = contract_file(upload)
    try:
        if ext == '.pdf':
            pages = PdfReader(BytesIO(raw)).pages
            text = '\n'.join(pages[i].extract_text() or '' for i in range(min(len(pages),80)))
        elif ext == '.docx':
            with ZipFile(BytesIO(raw)) as z:
                if z.getinfo('word/document.xml').file_size > 8000000:
                    raise BadRequest()
                root = etree.fromstring(z.read('word/document.xml'),
                    parser=etree.XMLParser(resolve_entities=False,no_network=True,load_dtd=False))
                text = '\n'.join(''.join(t.text or '' for t in p.iter('{*}t')) for p in root.iter('{*}p'))
        else:
            text = raw.decode('utf-8-sig')
            if ext == '.csv':
                text = '\n'.join(': '.join(row) for row in csv.reader(StringIO(text)) if len(row)==2)
    except Exception as exc:
        raise BadRequest() from exc
    result = {}
    for key, labels in LABELS.items():
        matches = re.findall(r'^[ \t]*(?:'+labels+r')\.?[ \t]*(?:[:=]|[ \t]+[-–])[ \t]*([^\r\n]+)',text[:500000],re.I|re.M)
        values = {v.strip() for v in matches if v.strip()}
        if len(values)!=1:
            continue
        value = values.pop()
        if key.endswith('_date'):
            for fmt in ('%Y-%m-%d','%d %B %Y','%d %b %Y','%d/%m/%Y','%d.%m.%Y'):
                try:
                    value = datetime.strptime(value,fmt).date().isoformat()
                    break
                except ValueError:
                    pass
            else:
                continue
        if key=='budget':
            m=re.fullmatch(r'([A-Z]{3}|€|£)?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*([A-Z]{3})?',value)
            if not m:
                continue
            unit=m[1] or m[4]
            if unit:
                result['currency']={'€':'EUR','£':'GBP'}.get(unit,unit)
            value=m[2].replace(',','')+('.'+m[3] if m[3] else '')
        if len(value)<=200:
            result[key]=value
    return result


def photo(upload):
    raw = upload.read(12*1024*1024+1)
    try:
        if len(raw)>12*1024*1024:
            raise BadRequest()
        with Image.open(BytesIO(raw),formats=['JPEG','PNG','WEBP']) as img:
            if img.width*img.height>25000000:
                raise BadRequest()
            img.thumbnail((2200,2200))
            out=BytesIO()
            ImageOps.exif_transpose(img).convert('RGB').save(out,'JPEG',quality=90)
            return base64.b64encode(out.getvalue())
    except (OSError,ValueError,Image.DecompressionBombError) as exc:
        raise BadRequest() from exc


def report(rows, brand):
    out=BytesIO()
    styles=getSampleStyleSheet()
    story=[]
    for row in rows:
        if story:
            story.append(PageBreak())
        story.extend([Paragraph(escape(brand)+' | Snag report',styles['Title']),
                      Paragraph(escape(row.project_id.name),styles['Heading2']),
                      Paragraph('#%s  %s'%(row.id,escape(row.name)),styles['Heading1'])])
        for label,value in [('Status',row.stage),('Priority',row.priority),('Location',row.location),
                            ('Created (UTC)',row.create_date),('Notes',row.notes)]:
            if value:
                story.append(Paragraph('<b>'+label+':</b> '+escape(str(value)).replace('\n','<br/>'),styles['BodyText']))
        story.append(Spacer(1,16))
        if row.photo:
            story.append(Picture(BytesIO(base64.b64decode(row.photo)),width=430,height=370,kind='proportional'))
        else:
            story.append(Paragraph('No photo attached',styles['BodyText']))
    SimpleDocTemplate(out,pagesize=A4,title='Snag report').build(story)
    return out.getvalue()
