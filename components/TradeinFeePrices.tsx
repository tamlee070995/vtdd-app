"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { clientErrorMessage, requestJson } from "@/lib/client-request";
import { FEE_GRADE_SIX_DEFAULT_PARTNER, feePriceKinds, feePriceStates, gradeKeys, sameFeePricePeriod, type FeeMissingProgram, type FeePriceDetail, type FeePriceGradeCount, type FeePriceKind, type FeePriceVersion,
  type FeeModelMapping, type FeeProgramRule } from "@/lib/tradein-fee-price-types";
import styles from "./TradeinFeePreview.module.css";
import FeeFileInput from "./FeeFileInput";
import { uiConfirm } from "./UiConfirm";
import { feeAllows } from "@/lib/tradein-fee-permissions";
import { feePriceGuide, feeRuleGuide } from "@/lib/tradein-fee-import-guide";
import TradeinFeeImportGuide from "./TradeinFeeImportGuide";
import type { FeeActor } from "@/lib/tradein-fee-workflow";

type Rule = { id: string; value: FeeProgramRule; local: boolean;disabled:boolean };
type Mapping = { id: string; value: FeeModelMapping };
type Overview = { success: boolean; base: FeePriceVersion[]; versions: FeePriceVersion[];
  partners: [string,string][]; rules: Rule[]; mappings: Mapping[]; models: string[]; missingPrograms: FeeMissingProgram[] };
type Recalculation = {updated:number;pending:number;unchanged?:number;locked?:number;skipped?:number};
const endpoint = "/api/tradein-fee/preview";
const money = new Intl.NumberFormat("vi-VN");
const clock = new Intl.DateTimeFormat("vi-VN", { timeZone:"Asia/Ho_Chi_Minh", dateStyle:"short", timeStyle:"short" });
const period = (value: string) => value.split("-").reverse().join("/");
const post = (data: object) => requestJson<{ success: boolean; version?: FeePriceDetail; recalculation?: Recalculation;caseIds?:string[] }>(endpoint, {
  method: "POST", headers: { "Content-Type":"application/json" }, body: JSON.stringify(data),
});

function PartnerField({ partners, initial = "" }: { partners: Overview["partners"]; initial?: string }) {
  return <label>Mã đối tác<input name="partner" list="fee-pricing-partners" inputMode="numeric" pattern="[0-9]{2,15}" maxLength={15}
    defaultValue={initial} placeholder="Để trống nếu dùng chung"/>
    <datalist id="fee-pricing-partners">{partners.map(([code,name])=><option key={code} value={code}>{name}</option>)}</datalist>
  </label>;
}

const recalcMessage=(result?:Recalculation)=>[
  result?.updated?`Đã tính lại ${result.updated} hồ sơ.`:"",
  result?.unchanged?`${result.unchanged} hồ sơ đã đúng bảng giá.`:"",
  result?.pending?`Còn ${result.pending} hồ sơ cần coi lại dữ liệu hoặc kỳ xử lý.`:"",
  result?.locked?`${result.locked} hồ sơ đang có người giữ quyền xử lý.`:"",
  result?.skipped?`${result.skipped} hồ sơ đã đóng kỳ hoặc vừa đổi tình trạng.`:"",
].filter(Boolean).join(" ");

export default function TradeinFeePrices({ mode, actor, seedCaseId, onModelQueue }: { mode: "books" | "rules"; actor:FeeActor; seedCaseId?:string; onModelQueue?:()=>void }) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<FeePriceDetail | null>(null);
  const [showUpload, setShowUpload] = useState(false);
  const [uploadTarget,setUploadTarget]=useState<FeePriceVersion|null>(null);
  const [kind, setKind] = useState<FeePriceKind>("model");
  const [count,setCount] = useState<FeePriceGradeCount>(6);
  const [replace, setReplace] = useState(false);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Rule | null>(null);
  const [picked,setPicked]=useState<FeeMissingProgram|null>();
  const [rulesTab, setRulesTab] = useState<"program"|"mapping">("program");
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [modelText,setModelText] = useState("");
  const lock = useRef(false);
  const mark = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    void requestJson<Overview>(endpoint+"?op=prices&view="+mode).then(result=>{ if(alive) setData(result); },
      cause=>{ if(alive) setError(clientErrorMessage(cause)); });
    return ()=>{ alive = false; };
  }, [mode]);
  useEffect(()=>{
    if(seedCaseId&&data?.missingPrograms.some(item=>item.caseIds.includes(seedCaseId)))
      document.getElementById("fee-program-form")?.scrollIntoView({block:"start"});
  },[data,seedCaseId]);

  async function refresh() { setData(await requestJson<Overview>(endpoint+"?op=prices&view="+mode)); }
  async function perform(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(""); setMessage("");
    try { await task(); }
    catch(cause) { setError(clientErrorMessage(cause)); }
    finally { lock.current = false; setBusy(false); }
  }

  function view(version: FeePriceDetail) {
    setDetail(version); setShowUpload(false); setReplace(false);
    requestAnimationFrame(()=>mark.current?.scrollIntoView({ block:"nearest" }));
  }

  function beginReplacement(item:FeePriceVersion) {
    setUploadTarget(item);setKind(item.kind);
    if(item.gradeCount)setCount(item.gradeCount);
    setShowUpload(true);setDetail(null);
    requestAnimationFrame(()=>mark.current?.scrollIntoView({block:"start"}));
  }

  async function toggleSource(item:FeePriceVersion) {
    const disable=item.state!=="withdrawn";
    if(disable&&!(await uiConfirm("Ngưng dùng bảng giá gốc này? Các hồ sơ đã tính vẫn giữ số tiền đã ghi.",{confirmLabel:"Ngưng dùng",danger:true})))return;
    void perform(async()=>{
      const response=await post({action:"price-source-status",id:item.id,disabled:disable});
      if(response.version)view(response.version);
      await refresh();
      setMessage(disable?"Đã ngưng dùng bảng giá gốc.":"Đã dùng lại bảng giá gốc.");
    });
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void perform(async()=>{
      const response = await requestJson<{ success:boolean; version:FeePriceDetail }>(endpoint+"?op=price-upload",{ method:"POST", body:form });
      view(response.version);
      setUploadTarget(null);
      setMessage(`Đã kiểm tra ${money.format(response.version.rows)} dòng và lưu bản nháp.`);
      await refresh();
    });
  }

  async function changeVersion(action: "dates" | "apply" | "withdraw" | "discard", dates?: FormData, version: FeePriceVersion | null = detail) {
    if(!version) return;
    if(action === "withdraw" && !(await uiConfirm("Thu hồi bảng giá đang dùng?",{confirmLabel:"Thu hồi",danger:true}))) return;
    if(action === "discard" && !(await uiConfirm("Bỏ bản nháp bảng giá này?",{confirmLabel:"Bỏ bản nháp",danger:true}))) return;
    void perform(async()=>{
      const response = await post({ action:"price-version", change:action, id:version.id, from:dates?.get("from") ?? version.from,
        to:dates?.get("to") ?? version.to, replace });
      if(response.version) view(response.version);
      setMessage(({ dates:"Đã lưu ngày hiệu lực.", apply:"Đã áp dụng bảng giá.", withdraw:"Đã thu hồi bảng giá.",
        discard:"Đã bỏ bản nháp." })[action]);
      await refresh();
    });
  }

  async function recalculateVersion(version:FeePriceVersion) {
    if(!(await uiConfirm(`Tính lại phí cho các hồ sơ đang xử lý dùng bảng giá “${version.name}”?`,{confirmLabel:"Tính lại"})))return;
    void perform(async()=>{
      const result=await post({action:"price-recalculate",id:version.id});
      setMessage(recalcMessage(result.recalculation)||"Chưa có hồ sơ đang xử lý dùng bảng giá này.");
      await refresh();
    });
  }

  async function recalculateOpenCases() {
    if(!(await uiConfirm("Tính lại giá cho toàn bộ hồ sơ chưa hoàn tất trong phạm vi của bạn?",{confirmLabel:"Tính lại"})))return;
    void perform(async()=>{
      const action="price-recalculate-open";
      const {caseIds=[]}=await post({action});
      const totals={updated:0,pending:0,unchanged:0,locked:0,skipped:0};
      for(let index=0;index<caseIds.length;index+=20){
        setMessage(`Đang tính lại giá · ${index}/${caseIds.length} hồ sơ.`);
        const {recalculation}=await post({action,ids:caseIds.slice(index,index+20)});
        if(!recalculation)throw new Error("Chưa nhận được kết quả tính lại.");
        for(const key of Object.keys(totals) as (keyof typeof totals)[])totals[key]+=recalculation[key]??0;
      }
      setMessage(recalcMessage(totals)||"Chưa có hồ sơ cần tính lại giá.");
      await refresh();
    });
  }

  function saveRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void perform(async()=>{
      const result=await post({ action:"price-rule", previousId:editing?.id, program:form.get("program"), partner:form.get("partner"), from:form.get("from"), to:form.get("to"),
        percent:Number(form.get("percent")), min:Number(form.get("min")), max:Number(form.get("max")), blockedPlatform:form.get("blockedPlatform"),note:form.get("note") });
      setEditing(null);setPicked(null);setMessage(["Đã lưu mức trợ giá.",recalcMessage(result.recalculation)].filter(Boolean).join(" ")); await refresh();
    });
  }
  function saveMapping(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void perform(async()=>{
      await post({ action:"price-mapping", raw:form.get("raw"), target:form.get("target"), partner:form.get("partner"), program:form.get("program"), sku:editMapping?.sku });
      setMapping(null); setModelText(""); setMessage("Đã lưu cách ghép model."); await refresh();
    });
  }
  async function removeOverride(id: string, kind: "rule"|"mapping") {
    if(!(await uiConfirm("Gỡ thiết lập này khỏi công cụ?",{confirmLabel:"Gỡ",danger:true}))) return;
    void perform(async()=>{ await post({ action:"price-remove-override", id, kind }); setEditing(null); setMapping(null); setModelText("");
      setMessage("Đã gỡ thiết lập."); await refresh(); });
  }
  function importRules(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();const form=new FormData(event.currentTarget);
    void perform(async()=>{
      const result=await requestJson<{success:boolean;rows:{row:number;error?:string}[];recalculation:Recalculation}>(endpoint+"?op=rules-upload",{method:"POST",body:form});
      const errors=result.rows.filter(row=>row.error);
      if(errors.length)setError(errors.slice(0,10).map(row=>"Dòng "+row.row+" "+row.error).join(" · ")+(errors.length>10?" · Còn "+(errors.length-10)+" dòng lỗi.":""));
      setMessage(["Đã nhập "+(result.rows.length-errors.length)+" mã trợ giá.",recalcMessage(result.recalculation)].filter(Boolean).join(" "));
      await refresh();
    });
  }

  const notices = <>{error && <p className={styles.error} role="alert">{error}</p>}
    {message && <p className={styles.mapping} role="status">{message}</p>}</>;
  if(!data) return <section className={styles.panel}>
    <h2>{mode==="books"?"Bảng giá & phiên bản":"Mã CT & ghép model"}</h2>
    {error ? <>{notices}<button className={styles.secondary} disabled={busy} onClick={()=>void perform(refresh)}>Thử lại</button></>
      : <p role="status">Đang tải dữ liệu bảng giá…</p>}
  </section>;
  const needle = query.trim().toLocaleLowerCase("vi");
  const matches = (text: string) => !needle || text.toLocaleLowerCase("vi").includes(needle);
  const catalogRows = [...data.versions, ...data.base.map(item=>item.state==="source"&&data.versions.some(version=>version.state==="published"&&sameFeePricePeriod(item,version))
    ? {...item,state:"superseded" as const} : item)];
  const currentMatch = detail && catalogRows.find(item=>item.id!==detail.id && ["source","published"].includes(item.state) && sameFeePricePeriod(item,detail));
  const partnerName=(code:string)=>data.partners.find(([id])=>id===code)?.[1]||code;
  const sourceScope = (item: FeePriceVersion) => [item.partner?partnerName(item.partner):"Dùng chung",
    item.program ? "Mã CT "+item.program : "", item.gradeCount===1?"Loại 6":item.gradeCount?item.gradeCount+" loại":""].filter(Boolean).join(" · ");
  const sourceName=(item:FeePriceVersion)=>item.id.startsWith("model-source-")?`Bảng theo loại · ${item.partner?partnerName(item.partner):"Dùng chung"}`:item.name;
  const missing=picked===undefined?data.missingPrograms.find(item=>seedCaseId&&item.caseIds.includes(seedCaseId)):picked;
  const missingKey=missing&&[missing.program,missing.partner,missing.from,missing.to].join("/");
  const ruleForm=editing?.value??missing;
  const canUpload=(item:FeePriceVersion)=>feeAllows(actor,item.program?"RULES.SPECIAL_PRICE":"SOURCES.UPLOAD");
  const formAnchor=()=>requestAnimationFrame(()=>document.getElementById("fee-program-form")?.scrollIntoView({block:"start",behavior:"smooth"}));
  const modelOptions = data.models.filter(item=>item.toLocaleLowerCase("vi").includes(modelText.toLocaleLowerCase("vi").trim())).slice(0,30);
  const rule = editing?.value;
  const editMapping = mapping?.value;

  if(mode==="rules") return <section className={styles.panel}>
    <div className={styles.sectionHead}><div ref={mark}><h2>Mã CT & ghép model</h2><p>Danh sách dùng chung cho Ngành hàng Apple và Android.</p></div></div>
    <div className={styles.priceTools}>
      <button className={styles.secondary} aria-pressed={rulesTab==="program"} onClick={()=>{setRulesTab("program");setQuery("");}}>Mã CT & trợ giá</button>
      <button className={styles.secondary} aria-pressed={rulesTab==="mapping"} onClick={()=>{setRulesTab("mapping");setQuery("");}}>Ghép model</button>
      {onModelQueue&&<button type="button" className={styles.secondary} onClick={onModelQueue}>Bảng theo dõi ghép model</button>}
    </div>
    {notices}
    {rulesTab==="program" ? <>
      {data.missingPrograms.length>0&&<details className={styles.missingPrograms} open>
        <summary>Mã CT chưa khai báo trợ giá <span>{new Set(data.missingPrograms.map(item=>item.program)).size} mã · {data.missingPrograms.reduce((n,item)=>n+item.caseIds.length,0)} hồ sơ</span></summary>
        <div className={styles.sectionHead}><p>Khoảng ngày gợi ý lấy từ ngày xuất của hồ sơ.</p>
          {feeAllows(actor,"RULES.IMPORT")&&<a className={styles.secondary} href={endpoint+"?op=rules-missing"} download>Tải Excel điền sẵn</a>}
        </div>
        <PriceTable headings={["Mã CT","Tên chương trình","Đối tác","Khoảng cần khai báo","Hồ sơ","Thao tác"]}>
          {data.missingPrograms.map(item=><tr key={[item.program,item.partner,item.from].join("/")}>
            <td><strong>{item.program}</strong></td><td>{item.title}</td>
            <td>{partnerName(item.partner)}<small>{item.partner}</small></td>
            <td>{period(item.from)} – {period(item.to)}</td><td>{item.caseIds.length}</td>
            <td>{feeAllows(actor,"RULES.PROGRAM")&&<button type="button" className={styles.caseLink} disabled={busy}
              onClick={()=>{setEditing(null);setPicked(item);formAnchor();}}>Khai báo</button>}</td>
          </tr>)}
        </PriceTable>
      </details>}
      {feeAllows(actor,"RULES.PROGRAM")&&<form id="fee-program-form" className={styles.priceEdit} key={editing?.id ?? missingKey ?? "new-rule"} onSubmit={saveRule}>
        <h3>{editing?"Sửa mức trợ giá":"Khai báo trợ giá"}</h3>
        <div className={`${styles.fields} ${styles.filters}`}>
          <label>Mã chương trình<input name="program" inputMode="numeric" pattern="[0-9]{2,10}" defaultValue={ruleForm?.program} required/></label>
          <PartnerField partners={data.partners} initial={ruleForm?.partner}/>
          <label>Từ ngày<input type="date" name="from" defaultValue={ruleForm?.from} required/></label>
          <label>Đến ngày<input type="date" name="to" defaultValue={ruleForm?.to} required/></label>
          <label>Tỉ lệ (%)<input type="number" min="0" max="100" step="0.01" name="percent" defaultValue={rule?.rule.percent} required/></label>
          <label>Tối thiểu (đ)<input type="number" min="0" max="1000000000" name="min" defaultValue={rule?.rule.min} required/></label>
          <label>Tối đa (đ)<input type="number" min="0" max="1000000000" name="max" defaultValue={rule?.rule.max} required/></label>
          <label>Hệ máy loại trừ<select name="blockedPlatform" defaultValue={rule?.rule.blockedPlatform ?? ""}><option value="">Áp dụng mọi hệ máy</option><option>APPLE</option><option>ANDROID</option></select></label>
          <label>Ghi chú<input name="note" defaultValue={rule?.note} maxLength={600}/></label>
        </div>
        <div className={styles.priceTools}><button className={styles.primary} disabled={busy}>Lưu trợ giá</button>
          {(editing||missing) && <button type="button" className={styles.secondary} onClick={()=>{setEditing(null);setPicked(null);}}>Khai báo mã khác</button>}</div>
      </form>}
      {feeAllows(actor,"RULES.IMPORT")&&<form className={styles.priceEdit} onSubmit={importRules}>
        <div className={styles.fields}><label>Tập tin trợ giá<FeeFileInput name="file" accept=".xlsx,.csv,.tsv" required/></label></div>
        <div className={styles.priceTools}><button className={styles.primary} disabled={busy||!feeAllows(actor,"RULES.PROGRAM")}>Nhập trợ giá</button>
          <a className={`${styles.secondary} ${styles.download}`} href={endpoint+"?op=rules-template"} download>Mẫu Excel</a>
          <a className={`${styles.secondary} ${styles.download}`} href={endpoint+"?op=rules-export"} download>Xuất Excel trợ giá</a>
          <a className={`${styles.secondary} ${styles.download}`} href={endpoint+"?op=rules-missing"} download>Mã CT chưa khai báo</a></div>
        <TradeinFeeImportGuide guide={feeRuleGuide}/>
      </form>}
      <p className={styles.intro}>Trợ giá tự rời bảng đang dùng sau ba tháng tính từ ngày hết hiệu lực.</p>
      <PriceSearch query={query} onQuery={setQuery} label="Tìm mã chương trình"/>
      <PriceTable headings={["Mã CT / Đối tác","Kỳ hiệu lực","Tỉ lệ · Tối thiểu · Tối đa","Thao tác"]}>
        {data.rules.filter(({value})=>matches([value.program,value.partner,partnerName(value.partner)].join(" "))).slice(0,100).map(item=><tr key={item.id}>
          <td><strong>{item.value.program}</strong>
            <span className={styles.rulePartner}>{item.value.partner ? partnerName(item.value.partner) : "Dùng chung"}</span>
            <small>{item.value.partner && partnerName(item.value.partner)!==item.value.partner ? item.value.partner+" · " : ""}
              {item.local ? "Trên web" : "Nguồn gốc"}{item.disabled?" · Đã ngưng":""}</small></td>
          <td>{period(item.value.from)} – {period(item.value.to)}</td>
          <td>{item.value.rule.percent}% · {money.format(item.value.rule.min)} đ · {money.format(item.value.rule.max)} đ</td>
          <td>{feeAllows(actor,"RULES.PROGRAM")&&<><button type="button" className={styles.caseLink} disabled={busy} onClick={()=>{setEditing(item);setError("");setMessage("");formAnchor();}}>Sửa</button>
            <button type="button" className={styles.caseLink} disabled={busy} onClick={()=>void perform(async()=>{
              await post({action:"price-rule-status",id:item.id,disabled:!item.disabled});await refresh();
              setMessage(item.disabled?"Đã áp dụng lại trợ giá.":"Đã ngưng áp dụng trợ giá.");
            })}>{item.disabled?"Áp dụng lại":"Ngưng áp dụng"}</button></>}
            {item.local &&feeAllows(actor,"RULES.PROGRAM")&&<button type="button" className={styles.caseLink} onClick={()=>removeOverride(item.id,"rule")}>Gỡ thiết lập</button>}</td>
        </tr>)}
      </PriceTable>
    </> : <>
      {feeAllows(actor,"RULES.MODEL_MAP")&&<form className={styles.priceEdit} key={mapping?.id??"new-mapping"} onSubmit={saveMapping}>
        <h3>Ghép tên máy với bảng giá</h3>
        <div className={`${styles.fields} ${styles.filters}`}>
          <label>Tên máy từ giao dịch<input name="raw" maxLength={180} defaultValue={editMapping?.raw} readOnly={Boolean(mapping)} required/></label>
          <label>Model trong bảng giá<input name="target" list="fee-pricing-models" value={modelText} onChange={event=>setModelText(event.target.value)} maxLength={180} required/>
            <datalist id="fee-pricing-models">{modelOptions.map(name=><option key={name} value={name}/>)}</datalist></label>
          {mapping?<label>Mã đối tác<input name="partner" readOnly value={editMapping?.partner}/></label>:<PartnerField partners={data.partners}/>}
          <label>Mã chương trình<input name="program" inputMode="numeric" pattern="[0-9]{2,10}" placeholder="Để trống nếu dùng chung" defaultValue={editMapping?.program}
            readOnly={Boolean(mapping)}/></label>
        </div>
        <div className={styles.priceTools}><button className={styles.primary} disabled={busy}>Lưu ghép model</button>
          {mapping && <button type="button" className={styles.secondary} onClick={()=>{setMapping(null);setModelText("");}}>Ghép model khác</button>}</div>
      </form>}
      <PriceSearch query={query} onQuery={setQuery} label="Tìm tên máy hoặc model"/>
      <PriceTable headings={["Tên máy","Model trong bảng giá","Đối tác · Mã CT","Thao tác"]}>
        {data.mappings.filter(item=>matches(item.value.raw+" "+item.value.target+" "+item.value.partner)).map(item=><tr key={item.id}>
          <td>{item.value.raw}{item.value.sku&&<small>Mã sản phẩm {item.value.sku}</small>}</td><td>{item.value.target}</td><td>{item.value.partner || "Dùng chung"}{item.value.program&&" · "+item.value.program}</td>
          <td>{feeAllows(actor,"RULES.MODEL_MAP")&&<><button type="button" className={styles.caseLink} onClick={()=>{setMapping(item);setModelText(item.value.target);mark.current?.scrollIntoView({block:"nearest"});}}>Sửa</button>
            <button type="button" className={styles.caseLink} onClick={()=>removeOverride(item.id,"mapping")}>Gỡ</button></>}</td>
        </tr>)}
      </PriceTable>
      {!data.mappings.length && <p className={styles.intro}>Chưa có tên máy nào được ghép.</p>}
    </>}
  </section>;

  return <section className={styles.panel}>
    <div className={styles.sectionHead}><div ref={mark}><h2>Bảng giá & phiên bản</h2><p>Đưa bảng theo loại hoặc giá niêm yết lên và áp dụng theo ngày xuất.</p></div>
      {feeAllows(actor,"SOURCES.UPLOAD")&&<button className={styles.primary} disabled={busy} onClick={()=>{setUploadTarget(null);setShowUpload(!showUpload);setDetail(null);setError("");setMessage("");}}>
        {showUpload?"Đóng khung tải":"Tải bảng giá lên"}</button>}
    </div>
    {notices}
    {feeAllows(actor,"RULES.RECALC")&&<div className={styles.priceTools}>
      <button type="button" className={styles.secondary} disabled={busy} onClick={recalculateOpenCases}>Tính lại giá toàn bộ hồ sơ chưa hoàn tất</button>
    </div>}
    {showUpload && <form className={styles.priceEdit} key={uploadTarget?.id??"new-price"} onSubmit={upload}>
      <h3>{uploadTarget?"Thay tập tin bảng giá":"Đưa bảng giá lên"}</h3>
      {uploadTarget&&<p>{sourceScope(uploadTarget)} · {period(uploadTarget.from)} – {period(uploadTarget.to)}. Sau khi coi bản nháp, bấm áp dụng để thay bảng.</p>}
      <div className={`${styles.fields} ${styles.filters}`}>
        {uploadTarget?<input type="hidden" name="kind" value={kind}/>:<label>Loại bảng<select name="kind" value={kind} onChange={event=>setKind(event.target.value as FeePriceKind)}>
          {Object.entries(feePriceKinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
        }
        {kind==="model" && (uploadTarget?<><input type="hidden" name="partner" value={uploadTarget.partner}/><input type="hidden" name="gradeCount" value={count}/>
          <input type="hidden" name="program" value={uploadTarget.program}/></>:<>
          <PartnerField key={count===1?"grade-six":"regular"} partners={data.partners} initial={count===1?FEE_GRADE_SIX_DEFAULT_PARTNER:""}/>
          <label>Số loại<select name="gradeCount" value={count} onChange={event=>{
            const choice=event.target.value;
            setCount(choice==="1"?1:choice==="5"?5:6);
          }}>
            <option value="5">5 loại</option><option value="6">6 loại · có Loại 5+</option><option value="1">Loại 6</option></select></label>
          {feeAllows(actor,"RULES.SPECIAL_PRICE")&&<label>Mã CT riêng<input name="program" inputMode="numeric" pattern="[0-9]{2,10}" placeholder="Để trống nếu dùng chung"/></label>}
        </>)}
        <label>Từ ngày<input type="date" name="from" defaultValue={uploadTarget?.from} readOnly={Boolean(uploadTarget)} required/></label>
        <label>Đến ngày<input type="date" name="to" defaultValue={uploadTarget?.to} readOnly={Boolean(uploadTarget)} required/></label>
        <label className={styles.fullField}>Tập tin bảng giá<FeeFileInput name="price" accept=".csv,.tsv,.xlsx" required/></label>
      </div>
      <div className={styles.priceTools}><a className={`${styles.secondary} ${styles.download}`} download href={endpoint+`?op=price-template&kind=${kind}&gradeCount=${count}`}>Tải mẫu Excel</a>
        <button className={styles.primary} disabled={busy}>{busy?"Đang đọc…":"Kiểm tra và lưu nháp"}</button>
        <button type="button" className={styles.secondary} onClick={()=>{setShowUpload(false);setUploadTarget(null);}}>Đóng</button></div>
      <TradeinFeeImportGuide guide={feePriceGuide(kind,count)}/>
    </form>}
    {detail && <div className={styles.priceEdit}>
      <div className={styles.sectionHead}><div><h3>{sourceName(detail)}</h3>
        <p>{feePriceKinds[detail.kind]} · {sourceScope(detail)} · {money.format(detail.rows)} dòng</p></div>
        <button type="button" className={styles.secondary} onClick={()=>setDetail(null)}>Đóng</button></div>
      <p>{period(detail.from)} – {period(detail.to)} · {feePriceStates[detail.state]}</p>
      {detail.warnings.map(warning=><p key={warning} className={styles.mapping}>{warning}</p>)}
      <PriceTable headings={detail.kind==="model" ? ["Model",...gradeKeys(detail.gradeCount).map(key=>"Loại "+key)] : ["Mã sản phẩm","Tên sản phẩm","Giá niêm yết"]}>
        {detail.preview.map(cell=><tr key={cell.key}><td>{cell.key}</td>{detail.kind==="model"
          ? cell.prices?.map((value,index)=><td key={index}>{value===null?"—":money.format(value)}
            {Boolean(cell.mwg?.[index]) && <small>MWG {money.format(cell.mwg![index])}</small>}</td>)
          : <><td>{cell.name||"—"}</td><td>{cell.amount > 0 ? money.format(cell.amount) : "—"}</td></>}</tr>)}
      </PriceTable>
      {detail.state==="draft" && <>
        {canUpload(detail)&&<form className={styles.fields} key={detail.id+detail.from+detail.to} onSubmit={event=>{event.preventDefault();changeVersion("dates",new FormData(event.currentTarget));}}>
          <label>Từ ngày<input name="from" type="date" defaultValue={detail.from} required/></label>
          <label>Đến ngày<input name="to" type="date" defaultValue={detail.to} required/></label>
          <div className={styles.fullField}><button className={styles.secondary} disabled={busy}>Lưu ngày hiệu lực</button></div>
        </form>}
        {currentMatch&&<label className={styles.checkField}><input type="checkbox" checked={replace} onChange={event=>setReplace(event.target.checked)}/>
          Thay bảng đang dùng cùng ngày hiệu lực</label>}
        <div className={styles.priceTools}>
          {feeAllows(actor,"SOURCES.PUBLISH")&&<button className={styles.primary} disabled={busy||Boolean(currentMatch&&!replace)} onClick={()=>changeVersion("apply")}>Áp dụng bảng giá</button>}
          {canUpload(detail)&&<button className={styles.secondary} disabled={busy} onClick={()=>changeVersion("discard")}>Bỏ bản nháp</button>}
        </div>
      </>}
      {detail.state==="published" &&feeAllows(actor,"SOURCES.ROLLBACK")&& <div className={styles.priceTools}><button className={styles.secondary} disabled={busy} onClick={()=>changeVersion("withdraw")}>Thu hồi bảng giá</button></div>}
      {detail.history.length>0&&<div className={styles.note}><strong>Lịch sử bảng giá</strong><ul>
        {detail.history.map((event,i)=><li key={i}>{event.label} · {event.actor} · {clock.format(new Date(event.at))}</li>)}</ul></div>}
    </div>}
    <p className={styles.hint}>Web tự dọn bảng giá sau ba tháng tính từ ngày hết hiệu lực. Hồ sơ giữ số tiền đã ghi.</p>
    <PriceSearch query={query} onQuery={setQuery} label="Tìm bảng giá"/>
    <PriceTable headings={["Bảng giá","Phạm vi","Kỳ hiệu lực","Dòng","Tình trạng","Thao tác"]}>
      {catalogRows.filter(item=>matches(sourceName(item)+" "+item.partner+" "+sourceScope(item))).map(item=><tr key={item.id}>
        <td><button className={styles.caseLink} disabled={busy} onClick={()=>void perform(async()=>{
          const result=await requestJson<{success:boolean;version:FeePriceDetail}>(endpoint+"?op=price&id="+encodeURIComponent(item.id));view(result.version);
        })}>{sourceName(item)}</button><small>{feePriceKinds[item.kind]}</small></td>
        <td>{sourceScope(item)}{item.partner&&<small>Mã đối tác {item.partner}</small>}</td><td>{period(item.from)} – {period(item.to)}</td>
        <td>{money.format(item.rows)}</td><td><span className={styles.state} data-state={item.state==="published"?"done":item.state}>{feePriceStates[item.state]}</span></td>
        <td><div className={styles.rowTools}>
          {canUpload(item)&&["source","published"].includes(item.state)&&<button type="button" className={styles.caseLink} disabled={busy} onClick={()=>beginReplacement(item)}>Thay tập tin</button>}
          {feeAllows(actor,"RULES.RECALC")&&item.kind==="model"&&item.state==="published"&&<button type="button" className={styles.caseLink}
            disabled={busy} onClick={()=>recalculateVersion(item)}>Tính lại phí hồ sơ</button>}
          {feeAllows(actor,"SOURCES.ROLLBACK")&&data.base.some(base=>base.id===item.id)&&["source","withdrawn"].includes(item.state)&&
            <button type="button" className={styles.caseLink} disabled={busy} onClick={()=>toggleSource(item)}>{item.state==="withdrawn"?"Dùng lại":"Ngưng dùng"}</button>}
          {feeAllows(actor,"SOURCES.ROLLBACK")&&item.state==="published"&&<button type="button" className={styles.caseLink} disabled={busy} onClick={()=>changeVersion("withdraw",undefined,item)}>Thu hồi</button>}
          {canUpload(item)&&item.state==="draft"&&<button type="button" className={styles.caseLink} disabled={busy} onClick={()=>changeVersion("discard",undefined,item)}>Bỏ bản nháp</button>}
        </div></td>
      </tr>)}
    </PriceTable>
  </section>;
}

function PriceSearch({ label, query, onQuery }: { label:string;query:string;onQuery:(value:string)=>void }) {
  return <div className={styles.fields}><label>{label}<input type="search" value={query} onChange={event=>onQuery(event.target.value)}/></label></div>;
}

function PriceTable({ headings, children }: { headings:string[]; children:ReactNode }) {
  return <div className={styles.tableWrap}><table className={styles.priceTable}>
    <thead><tr>{headings.map(heading=><th key={heading} scope="col">{heading}</th>)}</tr></thead><tbody>{children}</tbody>
  </table></div>;
}
