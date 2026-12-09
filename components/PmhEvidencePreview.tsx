"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { PmhRecord } from "@/lib/pmh-store";
import styles from "./PmhWorkspace.module.css";

type Preview = { slot: string; source: string } & ({ url: string; type: string } | { error: string });
const original={scale:1,x:0,y:0};

function ZoomablePhoto({url,label,onSwipe}:{url:string;label:string;onSwipe:(direction:number)=>void}) {
  const [view,setView]=useState(original);
  const frame=useRef<HTMLDivElement>(null),image=useRef<HTMLImageElement>(null);
  const pointer=useRef<{id:number;x:number;y:number;left:number;top:number}|null>(null);

  function limit(scale:number,x:number,y:number){
    const bounds=frame.current,photo=image.current;
    if(!bounds||!photo||scale===1)return {scale,x:0,y:0};
    const maxX=Math.max(0,(photo.clientWidth*scale-bounds.clientWidth)/2);
    const maxY=Math.max(0,(photo.clientHeight*scale-bounds.clientHeight)/2);
    return {scale,x:Math.max(-maxX,Math.min(maxX,x)),y:Math.max(-maxY,Math.min(maxY,y))};
  }
  function zoom(delta:number){
    setView(current=>limit(Math.min(4,Math.max(1,current.scale+delta)),current.x,current.y));
  }
  function start(event:PointerEvent<HTMLDivElement>){
    if(!event.isPrimary||event.button!==0)return;
    pointer.current={id:event.pointerId,x:event.clientX,y:event.clientY,left:view.x,top:view.y};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event:PointerEvent<HTMLDivElement>){
    const from=pointer.current;
    if(from?.id!==event.pointerId||view.scale===1)return;
    setView(limit(view.scale,from.left+event.clientX-from.x,from.top+event.clientY-from.y));
  }
  function end(event:PointerEvent<HTMLDivElement>){
    const from=pointer.current;
    if(from?.id!==event.pointerId)return;
    pointer.current=null;
    const distance=event.clientX-from.x;
    if(view.scale===1&&Math.abs(distance)>42&&Math.abs(distance)>Math.abs(event.clientY-from.y)*1.4)onSwipe(distance<0?1:-1);
  }
  return <>
    <div className={styles.zoomControls} role="group" aria-label="Thu phóng ảnh">
      <button type="button" aria-label="Thu nhỏ ảnh" disabled={view.scale===1} onClick={()=>zoom(-.5)}>−</button>
      <button type="button" aria-label="Phóng lớn ảnh" disabled={view.scale===4} onClick={()=>zoom(.5)}>+</button>
      <button type="button" className={styles.zoomReset} disabled={view.scale===1} aria-label="Về kích cỡ ban đầu" onClick={()=>setView(original)}>{Math.round(view.scale*100)}%</button>
    </div>
    <div ref={frame} className={styles.evidenceZoomFrame} data-zoomed={view.scale>1} onPointerDown={start} onPointerMove={move}
      onPointerUp={end} onPointerCancel={()=>{pointer.current=null;}} onLostPointerCapture={()=>{pointer.current=null;}}>
      {/* The private attachment is only available as a browser-local URL. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={image} src={url} alt={label} draggable={false} style={{transform:`translate(${view.x}px, ${view.y}px) scale(${view.scale})`}}/>
    </div>
  </>;
}

export default function PmhEvidencePreview({ record, openFirst=false }: { record: PmhRecord; openFirst?: boolean }) {
  const slotCount = record.flow === "ChienGia" ? 5 : 6;
  const items = record.body.images.slice(0, slotCount).flatMap((file, index) => file?.url ?
    [{ slot: String(index + 1), label: file.type?.startsWith("audio/")?`Ghi âm ${index + 1}`:file.type==="application/pdf"?`Chứng từ ${index + 1}`:`Ảnh ${index + 1}`, source: file.url }] : []);
  if (record.body.imeiMoiImage?.url) items.push({ slot: "new", label: "Ảnh IMEI máy mới", source: record.body.imeiMoiImage.url });
  const [choice, setChoice] = useState<string|null>();
  const selected=choice===undefined&&openFirst?items[0]?.slot:choice;
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<Preview>();
  const index = items.findIndex(item => item.slot === selected);
  const item = items[index];
  const source = item?.source;
  const href = item ? `/api/pmh/attachment?${new URLSearchParams({ id: record.id, slot: item.slot })}` : "";

  useEffect(() => {
    if (!selected || !source || !href) return;
    const controller = new AbortController();
    let url = "";
    fetch(href, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) {
          const problem = await response.json().catch(() => null);
          throw new Error(problem?.message || "Chưa mở được chứng từ.");
        }
        const file = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(file);
        setPreview({ slot: selected, source, url, type: file.type });
      })
      .catch(error => {
        if (!controller.signal.aborted) setPreview({ slot: selected, source, error: error instanceof Error ? error.message : "Chưa mở được chứng từ." });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [href, selected, source, attempt]);

  function choose(slot: string|null) {
    if (slot === selected) return;
    setPreview(undefined);
    setChoice(slot);
  }
  function moveBy(direction:number){
    const next=items[index+direction];
    if(next)choose(next.slot);
  }

  if (!items.length) return null;
  const current = preview && preview.slot === selected && preview.source === source ? preview : undefined;
  return <section className={styles.evidence} aria-label="Hình ảnh và chứng từ">
    <div className={styles.evidenceTabs}>
      {items.map(entry => <button key={entry.slot} type="button" aria-pressed={selected === entry.slot} onClick={() => choose(entry.slot)}>{entry.label}</button>)}
    </div>
    {item && <div className={styles.evidenceViewer} onKeyDown={event=>{
      if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight")return;
      event.preventDefault();moveBy(event.key==="ArrowLeft"?-1:1);
    }}>
      <div className={styles.evidenceBar}>
        <strong>{item.label} <small>{index + 1}/{items.length}</small></strong>
        <div className={styles.evidenceControls}>
          <button type="button" onClick={() => moveBy(-1)} disabled={index === 0} aria-label="Chứng từ trước">‹</button>
          <button type="button" onClick={() => moveBy(1)} disabled={index === items.length - 1} aria-label="Chứng từ sau">›</button>
          <button type="button" onClick={() => choose(null)} aria-label="Đóng phần coi ảnh">×</button>
        </div>
      </div>
      {!current ? <p className={styles.evidenceMessage} role="status">Đang tải chứng từ…</p> : "error" in current ?
        <p className={styles.evidenceMessage} role="alert">{current.error} <button type="button" onClick={() => { setPreview(undefined); setAttempt(value => value + 1); }}>Thử lại</button></p> :
        <div className={styles.evidenceMedia}>
          {/^image\/(jpeg|png|webp|gif|avif)$/.test(current.type) ?
            <ZoomablePhoto key={current.url} url={current.url} label={item.label} onSwipe={moveBy}/> :
            current.type.startsWith("audio/") ? <audio controls src={current.url}/> :
              current.type === "application/pdf" ? <iframe src={current.url} title={item.label} sandbox=""/> :
                <a href={current.url} download="chung-tu-pmh">Tải chứng từ</a>}
        </div>}
    </div>}
  </section>;
}
