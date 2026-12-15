import React,{useState} from 'react';

export function EvidencePhoto({value,change,pending}:{value?:string;change:(value:string)=>void;pending:(delta:number)=>void}){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function pick(e:React.ChangeEvent<HTMLInputElement>){
    const file=e.target.files?.[0];e.target.value='';if(!file)return;
    const url=URL.createObjectURL(file);
    pending(1);setBusy(true);setError('');
    try{
      const image=new Image();image.src=url;await image.decode();
      const scale=Math.min(1,1440/Math.max(image.naturalWidth,image.naturalHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      const ctx=canvas.getContext('2d')!;
      ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const photo=canvas.toDataURL('image/jpeg',.78);
      if(!photo.startsWith('data:image/jpeg;')||photo.length>3000000)throw Error();
      change(photo);
    }catch{setError('Cannot read photo. Choose a smaller JPEG or PNG.')}
    finally{URL.revokeObjectURL(url);pending(-1);setBusy(false)}
  }
  return <div className="flex flex-wrap gap-2 items-center py-2 text-xs">
    <label className="ops-tab cursor-pointer">Take photo<input hidden type="file" accept="image/*" capture="environment" disabled={busy} onChange={pick}/></label>
    <label className="ops-tab cursor-pointer">Choose photo<input hidden type="file" accept="image/*" disabled={busy} onChange={pick}/></label>
    {busy&&'Preparing…'}{error&&<span role="alert">{error}</span>}
    {value&&<><img className="h-16 rounded" alt="Site evidence" src={value}/><button type="button" disabled={busy} onClick={()=>change('')}>Remove</button></>}
  </div>
}
