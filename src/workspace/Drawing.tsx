import React,{useEffect,useRef,useState} from 'react'
import {ChevronLeft, ChevronRight, Download, ZoomIn, ZoomOut} from 'lucide-react'

const lib='/mep_execution/static/lib/'
export function Drawing({id,file}:{id:number,file:string}) {
 const canvas=useRef<HTMLCanvasElement>(null)
 const [pdf,setPdf]=useState<any>(null)
 const [page,move]=useState(1),[zoom,scale]=useState(1),[error,fail]=useState(''),[painted,ready]=useState(0)
 const url='/web/content/mep.document/'+id+'/attachment_data/'+encodeURIComponent(file)+'?download=true'
 useEffect(()=>{
   let closed=false,loader:any
   async function load(){
     const source=lib+'pdf.min.mjs'
     const engine=await import(/* @vite-ignore */ source)
     if(closed)return
     engine.GlobalWorkerOptions.workerSrc=lib+'pdf.worker.min.mjs'
     loader=engine.getDocument({url,isEvalSupported:false,enableXfa:false,disableFontFace:true})
     const doc=await loader.promise
     if(!closed)setPdf(doc)
   }
   if(file.toLowerCase().endsWith('.pdf'))load().catch(()=>{if(!closed)fail('Unable to preview this PDF. Verify the file and your project access.')})
   return ()=>{closed=true;loader?.destroy()}
 },[url])
 useEffect(()=>{
   if(!pdf)return
   let closed=false,task:any
   async function render(){
     ready(0)
     const sheet=await pdf.getPage(page)
     if(closed||!canvas.current)return
     const c=canvas.current
     const base=sheet.getViewport({scale:1})
     const ratio=Math.min(2,window.devicePixelRatio||1)
     const width=(c.parentElement!.clientWidth-4)*zoom
     const factor=Math.min(width*ratio/base.width,4096/Math.max(base.width,base.height))
     const viewport=sheet.getViewport({scale:factor})
     c.width=viewport.width;c.height=viewport.height;c.style.width=width+'px'
     task=sheet.render({canvasContext:c.getContext('2d'),viewport})
     await task.promise
     if(!closed)ready(page)
   }
   render().catch(()=>{if(!closed)fail('Page rendering failed.')})
   return ()=>{closed=true;task?.cancel()}
 },[pdf,page,zoom])
 return <div className="drawing">
   <div className="tools">
     <a className="flex items-center gap-2" href={url} download={file}><Download size={16}/>Download original</a>
     {pdf&&<>
     <button aria-label="Previous PDF page" disabled={page<=1} onClick={()=>move(page-1)}><ChevronLeft/></button>
     <span>Page {page} of {pdf.numPages}</span>
     <button aria-label="Next PDF page" disabled={page>=pdf.numPages} onClick={()=>move(page+1)}><ChevronRight/></button>
     <button aria-label="Zoom out" disabled={zoom<=1} onClick={()=>scale(zoom-.5)}><ZoomOut/></button>
     <button aria-label="Zoom in" disabled={zoom>=4} onClick={()=>scale(zoom+.5)}><ZoomIn/></button></>}
   </div>
   {error&&<p role="alert">{error}</p>}
   <div className="overflow-auto"><canvas ref={canvas} aria-label={file} data-page={painted} hidden={!pdf}/></div>
 </div>
}
