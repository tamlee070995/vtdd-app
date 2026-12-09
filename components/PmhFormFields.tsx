"use client";

import NextImage from "next/image";
import Link from "next/link";
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cleanPmhImeiInput, normalizePmhRamRom, PMH_IMEI_LENGTH, validatePmhImei, type PmhEntryView } from "@/lib/pmh-contract";
import { TRADEIN_GROUP_PATH } from "@/lib/portal-navigation";
import styles from "./PmhWorkspace.module.css";
import PmhImeiScanner from "./PmhImeiScanner";

const menu = [
  { view: "issued", title: "Xem lại PMH đã cấp", detail: "Tra theo IMEI máy cũ để xem lại phiếu mua hàng.", icon: "history", action: "Xem lại" },
  { view: "chien-gia", title: "Tổng giá TCDM thấp hơn đối thủ", detail: "Gởi hồ sơ Chiến giá khi tiền xác máy và tiền trợ giá cộng lại thấp hơn giá đối thủ.", icon: "price", action: "Lập hồ sơ" },
  { view: "ngoai-danh-sach", title: "Máy ngoài danh sách thu", detail: "Gởi hồ sơ thẩm định cho máy cũ chưa có trong danh sách thu.", icon: "phone", action: "Lập hồ sơ" },
] as const;

export function PmhPublicHeading({description, children}: {description: string; children?: ReactNode}) {
  return <header className={styles.heading}>
    <div className={styles.headingText}>
      <nav className={styles.crumbs} aria-label="Đường dẫn">
        <Link href={TRADEIN_GROUP_PATH}>Thu cũ đổi mới</Link><span aria-hidden="true">/</span><span aria-current="page">Hỗ trợ PMH</span>
      </nav>
      <h1>Hỗ trợ thu cũ đổi mới</h1>
      <p>{description}</p>
    </div>
    {children}
  </header>;
}

function Icon({ name }: { name: "history" | "price" | "phone" | "photo" }) {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === "history" && <><path d="M3 11a9 9 0 1 1 2 7m-2-7V5m0 6h6"/><path d="M12 7v5l3 2"/></>}
    {name === "price" && <path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>}
    {name === "phone" && <><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><path d="M10 18h4"/></>}
    {name === "photo" && <><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3"/></>}
  </svg>;
}

export function pmhViewTitle(view: PmhEntryView) {
  return menu.find(item => item.view === view)?.title ?? "Hồ sơ của tôi";
}

export function PmhMenu({ onChoose }: { onChoose: (view: PmhEntryView) => void }) {
  return <section className={styles.menu} aria-label="Chọn nghiệp vụ thu cũ đổi mới">
    {menu.map(({ view, title, detail, icon, action }) => <button key={view} type="button" className={styles.menuCard}
      data-view={view} onClick={() => onChoose(view)}>
      <span className={styles.menuIcon}><Icon name={icon}/></span>
      <span className={styles.menuText}><strong>{title}</strong><span>{detail}</span></span>
      <span className={styles.menuAction}>{action}<span aria-hidden="true">→</span></span>
    </button>)}
  </section>;
}

export function PmhSteps({ step }: { step: 1 | 2 | 3 }) {
  return <ol className={styles.steps} aria-label="Các bước lập hồ sơ">
    {["Thông tin", "IMEI & hồ sơ", "Chờ duyệt"].map((text, index) =>
      <li key={text} aria-current={step === index + 1 ? "step" : undefined} data-done={step > index + 1}>
        <span aria-hidden="true">{step > index + 1 ? "✓" : index + 1}</span><em>{text}</em>
      </li>)}
  </ol>;
}

function searchKey(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
}
function memoryKey(value:string) {
  return value.toLowerCase().replace(/gb?/g,"").replace(/tb/g,"t").replace(/[+_-]/g,"/").replace(/\s*\/\s*/g,"/");
}

export function PmhModelPicker({ label, placeholder, models, value, onValue, disabled = false, required = true, memory = false }: {
  label: string; placeholder: string; models: readonly string[]; value: string; onValue: (value: string) => void;
  disabled?: boolean; required?: boolean; memory?:boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const keyFor = memory ? memoryKey : searchKey;
  const index = useMemo(() => models.map(name => ({ name, key: keyFor(name) })), [models,keyFor]);
  const selected = models.includes(value);
  const tokens = selected ? [] : keyFor(value).trim().split(/\s+/).filter(Boolean);
  const matches: string[] = [];
  for (const model of index) {
    if (tokens.every(token => model.key.includes(token))) matches.push(model.name);
    if (matches.length === 30) break;
  }

  function choose(name: string) {
    onValue(name);
    setOpen(false);
    setActive(-1);
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      setActive(-1);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (!matches.length) return;
      const next = event.key === "ArrowDown" ? Math.min(active + 1, matches.length - 1) : active < 0 ? matches.length - 1 : Math.max(0, active - 1);
      setActive(next);
      requestAnimationFrame(() => document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" }));
    }
    if (event.key === "Enter" && open && matches[active]) {
      event.preventDefault();
      choose(matches[active]);
    }
  }

  return <div className={styles.field}>
    <label htmlFor={id}>{label}</label>
    <div className={styles.picker}>
      <input id={id} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${id}-options`}
        aria-activedescendant={open && matches[active] ? `${id}-${active}` : undefined}
        autoComplete="off" disabled={disabled} required={required} placeholder={placeholder} value={value} maxLength={memory?24:undefined}
        aria-describedby={memory?`${id}-hint`:undefined}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); setActive(-1); }}
        onChange={event => { onValue(event.target.value); setActive(-1); setOpen(true); }} onKeyDown={keyDown}/>
      <span className={styles.pickerArrow} aria-hidden="true">⌄</span>
      <div className={`${styles.options}${memory?` ${styles.compactOptions}`:""}`} id={`${id}-options`} role="listbox" aria-label={label} hidden={!open}>
        {matches.map((name, i) => <div key={name} id={`${id}-${i}`} role="option" aria-selected={value === name}
          data-active={i === active} onPointerMove={() => setActive(i)} onMouseDown={event => event.preventDefault()}
          onClick={() => choose(name)}>{name}</div>)}
        {!matches.length && <div className={styles.optionEmpty} role="status">{memory?(normalizePmhRamRom(value)?"Dùng dung lượng đã nhập.":"Xin nhập dung lượng theo mẫu bên dưới."):models.length?"Chưa tìm thấy máy phù hợp.":"Danh sách máy đang trống."}</div>}
      </div>
    </div>
    {memory&&<small id={`${id}-hint`}>Chọn trong danh sách hoặc nhập như 4GB/128GB.</small>}
  </div>;
}

export function pmhImeiError(value: string, historical = false) {
  try { validatePmhImei(value, historical); return ""; }
  catch (error) { return error instanceof Error ? error.message : "IMEI chưa đúng."; }
}

export function PmhImeiInput({ label, value, onValue, historical = false, additionalError = "" }: {
  label: string; value: string; onValue: (value: string) => void; historical?: boolean; additionalError?:string;
}) {
  const id = useId();
  const error = value ? pmhImeiError(value, historical)||additionalError : "";
  return <div className={styles.field}>
    <label htmlFor={`${id}-input`}>{label}</label>
    <div className={styles.imeiRow}>
    <input id={`${id}-input`} autoComplete="off" inputMode="numeric" maxLength={PMH_IMEI_LENGTH} pattern={`[0-9]{${PMH_IMEI_LENGTH}}`} value={value} required
      aria-invalid={Boolean(error)} aria-describedby={id} onChange={event => onValue(cleanPmhImeiInput(event.target.value))}
      onPaste={event=>{
        event.preventDefault();
        const input=event.currentTarget,start=input.selectionStart??value.length,end=input.selectionEnd??start;
        const remaining=PMH_IMEI_LENGTH-value.length+(end-start);
        const digits=cleanPmhImeiInput(event.clipboardData.getData("text")).slice(0,remaining);
        if(!digits)return;
        input.setRangeText(digits,start,end,"end");
        onValue(input.value);
      }}/>
    <PmhImeiScanner label={label} onValue={value => onValue(cleanPmhImeiInput(value))}/>
    </div>
    <small id={id} role="status">{error || (value.length === PMH_IMEI_LENGTH ? "Số kiểm tra Luhn đúng." : "Nhập đủ 15 số IMEI.")}</small>
  </div>;
}

export function PmhPhotoCard({ number, label, file, accept, disabled, needsSample, onPick, onSample }: {
  number?: number; label: string; file?: { data: string; name: string; type: string };
  accept?: string; disabled: boolean; needsSample?: boolean; onPick: (file?: File) => void; onSample?: () => void;
}) {
  const gallery=useRef<HTMLInputElement>(null),camera=useRef<HTMLInputElement>(null);
  const sampleNoticeId = useId();
  const photo=!(accept?.startsWith("audio/"));
  const blocked=disabled||needsSample;
  return <div className={styles.photoCard}>
    <div className={styles.photoPicker}>
      {number && <span className={styles.photoNumber} aria-hidden="true">{number}</span>}
      {file?.type.startsWith("image/") ? <NextImage src={file.data} width={112} height={70} alt="" unoptimized/> : <Icon name="photo"/>}
      <strong>{label}</strong>
      {file&&<span className={styles.photoName}>{file.name}</span>}
      {needsSample&&<p id={sampleNoticeId} className={styles.photoSampleNotice}>Xin coi hình mẫu trước khi chụp hoặc chọn ảnh.</p>}
    </div>
    <div className={styles.photoActions}>
      {photo&&<button type="button" className={styles.secondary} disabled={blocked} onClick={()=>camera.current?.click()}>Chụp ảnh</button>}
      <button type="button" className={styles.secondary} disabled={blocked} onClick={()=>gallery.current?.click()}>{photo?"Chọn tập tin":"Chọn tập tin ghi âm"}</button>
      {onSample&&<button type="button" className={needsSample?styles.primary:styles.secondary} disabled={disabled} onClick={onSample}
        aria-label={`Coi hình mẫu: ${label}`} aria-describedby={needsSample?sampleNoticeId:undefined}>Coi mẫu</button>}
    </div>
    {photo&&<input hidden type="file" ref={camera} accept="image/*" capture="environment" disabled={blocked} aria-label={`Máy ảnh: ${label}`}
      onChange={event=>{const selected=event.currentTarget.files?.[0];event.currentTarget.value="";onPick(selected);}}/>}
    <input hidden type="file" ref={gallery} accept={accept??"image/*"} disabled={blocked} aria-label={`Tập tin: ${label}`}
      onChange={event=>{const selected=event.currentTarget.files?.[0];event.currentTarget.value="";onPick(selected);}}/>
  </div>;
}
