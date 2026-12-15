import { appPath } from "./path";
import React, { useEffect, useState } from "react";
import { tg, requestKey } from "./api";

export async function uploadScreenshot(file: File, key = requestKey(), catalogTrack?: string): Promise<string> {
  if (!["image/png","image/jpeg","image/webp"].includes(file.type)) throw new Error("Выберите PNG, JPEG или WebP.");
  if (file.size > 8 * 1024 * 1024) throw new Error("Исходный скриншот должен быть меньше 8 МБ.");
  let blob: Blob = file;
  if (file.size > 1048576) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url;
      await img.decode();
      const scale = Math.min(1,1400 / Math.max(img.width,img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width*scale); canvas.height = Math.round(img.height*scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Не удалось подготовить скриншот.");
      ctx.fillStyle = "#fff"; ctx.fillRect(0,0,canvas.width,canvas.height); ctx.drawImage(img,0,0,canvas.width,canvas.height);
      blob = await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error("Не удалось сжать скриншот.")),"image/jpeg",0.8));
    } finally { URL.revokeObjectURL(url); }
  }
  if (blob.size > 1048576) throw new Error("Уменьшите скриншот до 1 МБ.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(appPath(catalogTrack ? "/api/admin/catalog-image" : "/api/attachments"),{method:"POST",signal:controller.signal,headers:{...(catalogTrack ? {"X-Admin-Track":catalogTrack} : {}),Authorization:"tma "+tg().initData,"Content-Type":blob.type,"Idempotency-Key":key},body:blob});
    const result: any = await response.json();
    if (!response.ok) throw new Error(result.error || "Не удалось загрузить скриншот.");
    return result.id;
  } catch (e) {
    if (controller.signal.aborted) throw new Error("Загрузка задержалась. Попробуйте ещё раз.");
    throw e;
  } finally { clearTimeout(timer); }
}

export function Attachment({ id }: { id: string }) {
  const [url,setUrl] = useState(""), [error,setError] = useState("");
  useEffect(()=>{
    const controller = new AbortController(); let objectUrl = "";
    setUrl("");setError("");
    fetch(appPath("/api/attachments/")+encodeURIComponent(id),{signal:controller.signal,headers:{Authorization:"tma "+tg()?.initData}})
      .then(async r=>{if(!r.ok) throw new Error("Скриншот недоступен"); return r.blob();})
      .then(blob=>{if(controller.signal.aborted)return; objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);})
      .catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return ()=>{controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[id]);
  return url ? <a href={url} target="_blank" rel="noreferrer"><img className="proof-image" src={url} alt="Скриншот подтверждения" /></a> : <small>{error || "Загружаем скриншот…"}</small>;
}

export function CatalogImagePreview({id,file}:{id?:string;file?:File}) {
 const [url,setUrl]=useState("");
 useEffect(()=>{const controller=new AbortController();let objectUrl="";setUrl("");if(file){objectUrl=URL.createObjectURL(file);setUrl(objectUrl);}else if(id){fetch(appPath("/api/catalog-images/")+encodeURIComponent(id),{signal:controller.signal,headers:{Authorization:"tma "+tg()?.initData}}).then(async r=>{if(!r.ok)throw Error();return r.blob();}).then(blob=>{if(!controller.signal.aborted){objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);}}).catch(()=>{});}return()=>{controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};},[id,file]);
 return url?<img className="catalog-preview" src={url} alt="Фото подарка" />:null;
}
