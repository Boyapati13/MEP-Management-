type Cell=string|number|null|undefined;
export const stockColumns=['sku','material','unit','category','storage_location','current_stock','min_stock_level','unit_cost','currency','original_stock'];
export function stockSheet(items:Record<string,Cell>[],site=false){
  const columns=site?stockColumns.filter(k=>k!=='currency'):stockColumns;
  return [columns,...items.map(item=>columns.map(k=>item[k==='original_stock'?'current_stock':k]))];
}
const xml=(value:Cell)=>String(value??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export async function workbook(rows:Cell[][]){
  const {default:Zip}=await import('jszip');
  const zip=new Zip();
  const ns='http://schemas.openxmlformats.org/',sheet=ns+'spreadsheetml/2006/main',rel=ns+'officeDocument/2006/relationships';
  zip.file('[Content_Types].xml','<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
  const relationship=(kind:string,target:string)=>'<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+kind+'" Target="'+target+'"/></Relationships>';
  zip.file('_rels/.rels',relationship('officeDocument','xl/workbook.xml'));
  zip.file('xl/_rels/workbook.xml.rels',relationship('worksheet','worksheets/sheet1.xml'));
  zip.file('xl/workbook.xml','<workbook xmlns="'+sheet+'" xmlns:r="'+rel+'"><sheets><sheet name="Register" sheetId="1" r:id="rId1"/></sheets></workbook>');
  const body=rows.map((row,i)=>'<row r="'+(i+1)+'">'+row.map((v,j)=>{
    const ref=String.fromCharCode(65+j)+(i+1);
    return typeof v==='number'&&Number.isFinite(v)?'<c r="'+ref+'"><v>'+v+'</v></c>':'<c r="'+ref+'" t="inlineStr"><is><t>'+xml(v)+'</t></is></c>';
  }).join('')+'</row>').join('');
  zip.file('xl/worksheets/sheet1.xml','<worksheet xmlns="'+sheet+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="'+rows[0].length+'" width="22" customWidth="1"/></cols><sheetData>'+body+'</sheetData></worksheet>');
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE'});
}
export async function exportSheet(rows:Cell[][],name:string,excel=true){
  const csv=(v:Cell)=>'"'+(typeof v==='string'&&/^\s*[=+@-]/.test(v)?"'":"")+String(v??'').replace(/"/g,'""')+'"';
  const file=excel?new Blob([new Uint8Array(await workbook(rows))],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}):
    new Blob(['\uFEFF'+rows.map(row=>row.map(csv).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');a.download=name+(excel?'.xlsx':'.csv');a.href=URL.createObjectURL(file);a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
