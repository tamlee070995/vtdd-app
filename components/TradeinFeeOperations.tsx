"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { clientErrorMessage, requestJson } from "@/lib/client-request";
import { feeBulkGuide, feeDataGuide, feeMappingGuide } from "@/lib/tradein-fee-import-guide";
import PasswordInput from "./PasswordInput";
import TradeinFeeImportGuide from "./TradeinFeeImportGuide";
import TradeinFeeNote from "./TradeinFeeNote";
import { feeAllows } from "@/lib/tradein-fee-permissions";
import { feeDecisionLabels, feeStatusLabels, type FeeActor, type FeeCase, type FeeStatus } from "@/lib/tradein-fee-workflow";
import styles from "./TradeinFeePreview.module.css";
import FeeFileInput from "./FeeFileInput";
import { uiConfirm } from "./UiConfirm";

const endpoint="/api/tradein-fee/preview";
type Op="bulk"|"presupport"|"activity"|"unmapped"|"batch"|"sources"|"bonus"|"password";
type Period={month:string;open:boolean;default?:boolean};
type Result={row:number;imei?:string;program?:string;id?:string;status?:FeeStatus;error?:string;input?:Record<string,unknown>;ok?:boolean};
type Source={id:string;name:string;state:string;rows:number;preview:{oldImei:string;newImei:string;date:string;model:string;partner:string}[]};
type Notice={id:string;caseId:string;title:string;status:FeeStatus;at:string;read:boolean;alert:string};
type Prepay={id:string;imei:string;decision:"full"|"partial";note:string;usedCase:string|null;value?:number;supportMode?:string};
type Bonus={partner:string;from:string;to:string;low:number;high:number;bonus:number;note:string;active:boolean};
type ModelQueueRow=Pick<FeeCase,"id"|"title"|"imei"|"oldImei"|"oldModel"|"program"|"partner"|"date"|"revision">;
type OperationQueueRow=ModelQueueRow&Partial<Pick<FeeCase,"note"|"calculation">>;
type ModelQueue={row:ModelQueueRow;canOpen:boolean;model:string;sku:string;suggestions:string[];state:"unmapped"|"ready"|"blocked";issue:string};
type Data={periods?:Period[];notices?:Notice[];presupport?:Prepay[];modelQueue?:ModelQueue[];sources?:Source[];rules?:{id:string;value:Bonus}[]};
const queueStates={unmapped:"Cần ghép model",ready:"Sẵn sàng tính lại",blocked:"Còn thiếu dữ liệu"} as const;
const labels:Record<Op,string>={bulk:"Nhập hồ sơ hàng loạt",presupport:"Hỗ trợ trước",activity:"Việc cần làm và thông báo",unmapped:"Model chưa ghép",
  batch:"Xử lý hàng loạt",sources:"Nguồn giao dịch",bonus:"Thưởng nóng",password:"Đổi mật khẩu"};
const date = new Intl.DateTimeFormat("vi-VN",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"});
const money = new Intl.NumberFormat("vi-VN",{style:"currency",currency:"VND"});
export function feePost<T extends object>(body:object) {return requestJson<T&{success:boolean}>(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});}
const upload=(path:string,body:FormData,timeoutMs?:number)=>requestJson<{success:boolean;rows?:Result[];sources?:Source[]}>(endpoint+"?op="+path,{method:"POST",body},timeoutMs);

export function FeeToolTable({head,children}:{head:string[];children:ReactNode}) {
  return <div className={styles.tableWrap}><table className={styles.priceTable}><thead><tr>{head.map(label=><th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}
function Results({rows}:{rows:Result[]}) {
  if(!rows.length)return null;
  const errors=rows.filter(row=>row.error);
  return <><FeeToolTable head={["Dòng","IMEI / Mã","Kết quả"]}>{rows.map((row,i)=><tr key={i}><td>{row.row}</td>
    <td>{row.imei||row.program||row.id||"—"}</td><td>{row.error|| (row.status?feeStatusLabels[row.status]:row.ok?"Đã lưu":"Có thể nhập")}</td></tr>)}</FeeToolTable>
    {errors.length>0&&<button type="button" className={styles.secondary} onClick={()=>{
      const cell=(value:string)=>'"'+(/^[=+\-@\t\r]/.test(value)?"'":"")+value.replace(/"/g,'""')+'"';
      const text="\uFEFFDòng,Mã,Lý do\r\n"+errors.map(row=>[String(row.row),row.imei||row.program||row.id||"",row.error??""].map(cell).join(",")).join("\r\n");
      const object=URL.createObjectURL(new Blob([text],{type:"text/csv;charset=UTF-8"}));
      const link=document.createElement("a");link.href=object;link.download="dong-can-coi-lai.csv";link.click();setTimeout(()=>URL.revokeObjectURL(object),1000);
    }}>Tải danh sách dòng cần coi lại</button>}</>;
}

export function FeeSupportFields({pre=false}:{pre?:boolean}) {
  const [decision,setDecision]=useState("full");
  return <>
    <label>Cách hỗ trợ<select name="decision" value={decision} onChange={event=>setDecision(event.target.value)}>
      <option value="full">Hỗ trợ toàn bộ</option><option value="partial">Hỗ trợ một phần</option>{!pre&&<><option value="none">Không hỗ trợ</option><option value="risk">Chuyển rủi ro</option></>}
    </select></label>
    {decision==="partial"&&<>
      <label>Tính theo<select name="supportMode"><option value="percent">Tỉ lệ (%)</option><option value="amount">Số tiền (đ)</option></select></label>
      <label>Mức hỗ trợ<input name="value" type="number" min="1" required/></label>
    </>}
    <label className={styles.fullField}>Ghi chú<textarea name="note" rows={2} required={pre||decision!=="full"}/></label>
  </>;
}
export function feeSupportData(form:FormData) {
  return {decision:form.get("decision"),supportMode:form.get("supportMode"),value:Number(form.get("value")),note:form.get("note")};
}
type Props={mode:Op;actor:FeeActor;cases:FeeCase[];onOpen:(id:string)=>void;onRefresh:()=>void};
export default function TradeinFeeOperations({mode,actor,cases,onOpen,onRefresh,onUnread}:Props & {onUnread:(count:number)=>void}) {
  const [data,setData]=useState<Data>({});
  const [rows,setRows]=useState<Result[]>([]);
  const [bulkKey,setBulkKey]=useState("");
  const [bulkPassword,setBulkPassword]=useState("");
  const [selection,setSelection]=useState<string[]>([]);
  const [feedback,setFeedback]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [month,setMonth]=useState("");
  const [edit,setEdit]=useState<{id:string;value:Bonus}|null>(null);
  const [query,setQuery]=useState("");
  const [queueState,setQueueState]=useState<keyof typeof queueStates|"">("");
  useEffect(()=>{
    if(mode==="bulk"||mode==="batch"||mode==="password")return;
    let live=true;
    const op=mode==="sources"?"data-sources":mode==="bonus"?"bonus":mode==="unmapped"?"model-queue":"operations";
    void requestJson<Data&{success:boolean}>(endpoint+"?op="+op).then(result=>{if(live){
      setData(result);
      if(mode==="activity"&&result.notices)onUnread(result.notices.filter(item=>!item.read).length);
    }},
      cause=>{if(live)setError(clientErrorMessage(cause));});
    return ()=>{live=false;};
  },[mode,onUnread]);

  async function changeNotice(change:"all"|"hide"|"read", id?:string) {
    const result=await feePost<{notices:Notice[]}>({action:"notice",change,id});
    setData(result);
    onUnread(result.notices.filter(item=>!item.read).length);
  }

  async function run(action:()=>Promise<void>) {
    if(busy)return;
    setBusy(true);setFeedback("");setError("");
    try{await action();}catch(cause){setError(clientErrorMessage(cause));}finally{setBusy(false);}
  }
  function submit(callback:(form:FormData)=>Promise<void>) {return (event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();const form=new FormData(event.currentTarget);void run(()=>callback(form));
  };}
  const good=rows.filter(row=>row.input).length;
  const needsPassword=rows.some(row=>row.input&&row.input.mode!=="difference");
  const queue=data.modelQueue??[];
  const queueById=new Map(queue.map(item=>[item.row.id,item]));
  const candidates:OperationQueueRow[]=mode==="unmapped"?queue.filter(item=>!queueState||item.state===queueState).map(item=>item.row):cases.filter(item=>item.status==="partner");
  const matching=candidates.filter(row=>[row.title,row.id,row.imei,row.oldImei,row.oldModel,row.program,row.note].join(" ")
    .toLocaleLowerCase("vi").includes(query.toLocaleLowerCase("vi")));
  const targets=mode==="unmapped"?matching:matching.slice(0,150);
  const selectable=targets.filter(item=>mode!=="unmapped"||(queueById.get(item.id)?.state==="ready"&&queueById.get(item.id)?.canOpen));
  const selectableIds=new Set(selectable.map(row=>row.id));
  const chosen=selectable.filter(item=>selection.includes(item.id));
  function toggle(id:string) {setSelection(items=>items.includes(id)?items.filter(item=>item!==id):items.length<(mode==="batch"?100:50)?[...items,id]:items);}
  async function refreshModels() {setData(await requestJson<Data&{success:boolean}>(endpoint+"?op=model-queue"));setSelection([]);}
  function batch(form:FormData) {
    return feePost<{rows:Result[]}>({action:"bulk-action",event:mode==="unmapped"?"recalculate":"decide",...feeSupportData(form),
      rows:chosen.map(item=>({id:item.id,revision:item.revision,operation:crypto.randomUUID()}))})
      .then(async result=>{
        setRows(result.rows);setSelection([]);setFeedback(`Đã xử lý ${result.rows.filter(item=>!item.error).length} hồ sơ.`);
        if(mode==="unmapped")await refreshModels();
        onRefresh();
      });
  }
  return <section className={styles.panel}>
    <h2>{labels[mode]}</h2>
    {error&&<p className={styles.error} role="alert">{error}</p>}
    {feedback&&<p className={styles.mapping} role="status">{feedback}</p>}
    {mode==="bulk"&&<>
      <form className={styles.priceEdit} onSubmit={submit(async form=>{
        setRows([]);setBulkPassword("");
        const result=await upload("bulk-upload",form);setRows(result.rows??[]);setBulkKey(crypto.randomUUID());setFeedback("Đã đọc tập tin. Xin coi lại từng dòng trước khi nhập.");
      })}>
        <div className={styles.fields}><label>Tập tin hồ sơ<FeeFileInput name="file" accept=".csv,.tsv,.xlsx" required/></label></div>
        <div className={styles.priceTools}><a className={`${styles.secondary} ${styles.download}`} download href={endpoint+"?op=bulk-template"}>Tải mẫu Excel</a>
        <button className={styles.primary} disabled={busy}>Coi trước tập tin</button></div>
      </form>
      <TradeinFeeImportGuide guide={feeBulkGuide}/>
      <Results rows={rows}/>
      {needsPassword&&<div className={`${styles.fields} ${styles.passwordField}`}>
        <label htmlFor="fee-bulk-password">Mật khẩu xác nhận gởi đợt hồ sơ</label>
        <PasswordInput id="fee-bulk-password" autoComplete="current-password" value={bulkPassword} disabled={busy} onChange={event=>setBulkPassword(event.target.value)}/>
      </div>}
      {good>0&&<div className={styles.priceTools}>{[false,true].map(send=><button className={send?styles.primary:styles.secondary} disabled={busy||send&&needsPassword&&!bulkPassword} key={String(send)} onClick={()=>void run(async()=>{
        const result=await feePost<{rows:Result[]}>({action:"bulk-cases",operation:bulkKey,rows:rows.filter(item=>item.input).map(item=>item.input),submit:send,
          currentPassword:send&&needsPassword?bulkPassword:undefined});
        setBulkPassword("");setRows(result.rows);setFeedback(`Đã ghi nhận ${result.rows.filter(item=>!item.error).length} hồ sơ.`);onRefresh();
      })}>{send?"Nhập và gởi hồ sơ":"Nhập vào hồ sơ nháp"}</button>)}</div>}
    </>}
    {mode==="presupport"&&<>
      <form className={styles.priceEdit} onSubmit={submit(async form=>{
        const result=await feePost<Data>({action:"presupport",imei:form.get("imei"),...feeSupportData(form)});setData(result);setFeedback("Đã lưu hỗ trợ trước.");
      })}>
        <div className={styles.fields}><label>IMEI / Sê ri<input name="imei" maxLength={20} required/></label><FeeSupportFields pre/></div>
        <button className={styles.primary} disabled={busy}>Lưu hỗ trợ trước</button>
      </form>
      <FeeToolTable head={["IMEI / Sê ri","Cách hỗ trợ","Ghi chú","Tình trạng"]}>{data.presupport?.map(item=><tr key={item.id}><td>{item.imei}</td>
        <td>{feeDecisionLabels[item.decision]}{item.value?" · "+item.value+(item.supportMode==="percent"?"%":" đ"):""}</td><td>{item.note}</td>
        <td>{item.usedCase?<button className={styles.caseLink} onClick={()=>onOpen(item.usedCase!)}>Đã dùng</button>:"Chờ hồ sơ"}</td></tr>)}</FeeToolTable>
    </>}
    {mode==="activity"&&<>
      <button className={styles.secondary} disabled={busy} onClick={()=>void run(()=>changeNotice("all"))}>Đánh dấu đã đọc hết</button>
      <FeeToolTable head={["Thông báo","Tình trạng","Thời giờ","Thao tác"]}>{data.notices?.map(item=><tr key={item.id}>
        <td>{item.caseId?<button className={styles.caseLink} onClick={()=>onOpen(item.caseId)}>{item.title}</button>:item.title}{item.alert&&<small>{item.alert}</small>}</td>
        <td>{feeStatusLabels[item.status]}{!item.read&&" · Mới"}</td><td>{date.format(new Date(item.at))}</td><td>
        <button className={styles.caseLink} disabled={busy} onClick={()=>void run(()=>changeNotice(item.read?"hide":"read",item.id))}>
          {item.read?"Dọn thông báo":"Đánh dấu đã đọc"}</button></td></tr>)}</FeeToolTable>
      {data.notices?.length===0&&<p>Chưa có thông báo.</p>}
    </>}
    {(mode==="unmapped"||mode==="batch")&&<>
      {mode==="unmapped"&&<>
        <p className={styles.intro}>Coi model đề nghị theo bảng giá đang áp dụng. Khi có nhiều phiên bản, xin đối chiếu mã sản phẩm và dung lượng trước khi xác nhận.</p>
        <div className={styles.queues} aria-label="Tình trạng ghép model">
          <button type="button" className={styles.queue} aria-pressed={queueState===""} onClick={()=>setQueueState("")}><span>Tất cả hồ sơ chờ phí</span><strong>{queue.length}</strong></button>
          {(Object.keys(queueStates) as (keyof typeof queueStates)[]).map(state=><button key={state} type="button" className={styles.queue}
            aria-pressed={queueState===state} onClick={()=>setQueueState(state)}><span>{queueStates[state]}</span><strong>{queue.filter(item=>item.state===state).length}</strong></button>)}
        </div>
        <form className={styles.priceEdit} onSubmit={submit(async form=>{
          const result=await upload("mapping-upload",form);const imported=result.rows??[];
          setRows(imported);setFeedback(`Đã lưu ${imported.filter(item=>item.ok).length} dòng ghép model. Chọn các hồ sơ sẵn sàng để tính phí.`);
          await refreshModels();
        })}>
          {feeAllows(actor,"UNMAPPED.MANAGE")&&feeAllows(actor,"RULES.MODEL_MAP")&&<label>Tập tin ghép model<FeeFileInput name="file" accept=".xlsx,.csv" required/></label>}
          <div className={styles.priceTools}>
            <a className={styles.secondary} href={endpoint+"?op=mapping-export"} download>Xuất Excel model chưa ghép</a>
            {feeAllows(actor,"UNMAPPED.MANAGE")&&feeAllows(actor,"RULES.MODEL_MAP")&&<button className={styles.primary} disabled={busy}>Nhập tập tin ghép model</button>}
            <button type="button" className={styles.secondary} disabled={busy} onClick={()=>void run(refreshModels)}>Cập nhật danh sách</button>
          </div>
          <TradeinFeeImportGuide guide={feeMappingGuide}/>
        </form>
      </>}
      <div className={styles.fields}><label>Tìm hồ sơ<input type="search" value={query} onChange={event=>setQuery(event.target.value)}/></label></div>
      {selectable.length>0&&<div className={styles.priceTools}><button className={styles.secondary} type="button" onClick={()=>setSelection(selectable.slice(0,mode==="batch"?100:50).map(row=>row.id))}>
        {mode==="unmapped"?"Chọn hồ sơ sẵn sàng":"Chọn các hồ sơ đang hiện"}</button><button className={styles.secondary} type="button" onClick={()=>setSelection([])}>Bỏ chọn</button></div>}
      <FeeToolTable head={["Chọn","Hồ sơ / máy","IMEI",...(mode==="batch"?["Ghi chú PBH","Phí lệch"]:["Model bảng giá","Tình trạng"])]}>{targets.map(row=><tr key={row.id}>
        <td><input type="checkbox" disabled={!selectableIds.has(row.id)} checked={selection.includes(row.id)} aria-label={"Chọn "+row.imei} onChange={()=>toggle(row.id)}/></td>
        <td>{mode==="unmapped"&&!queueById.get(row.id)?.canOpen?row.title:<button className={styles.caseLink} onClick={()=>onOpen(row.id)}>{row.title}</button>}</td>
        <td>{row.oldImei||row.imei}</td>{mode==="batch"?<>
          <td className={styles.noteCell}><TradeinFeeNote note={row.note||"—"}/></td>
          <td className={styles.moneyCell}>{row.calculation?money.format(row.calculation.amount):"Chờ dữ liệu"}</td>
        </>:<><td>{queueById.get(row.id)?.suggestions?.length&&feeAllows(actor,"UNMAPPED.MANAGE")&&feeAllows(actor,"RULES.MODEL_MAP")?
          <form onSubmit={submit(async form=>{
            const result=await feePost<{calculated:boolean;issue?:string}>({action:"confirm-model-suggestion",id:row.id,revision:row.revision,target:form.get("target")});
            await refreshModels();
            onRefresh();
            setFeedback(result.calculated?"Đã ghép model và tính lại phí.":"Đã ghép model."+(result.issue?` ${result.issue}`:""));
          })}>
            <label>{queueById.get(row.id)?.sku?`Mã sản phẩm ${queueById.get(row.id)?.sku}`:"Model đề nghị"}
              <select name="target" defaultValue={queueById.get(row.id)?.suggestions.length===1?queueById.get(row.id)?.suggestions[0]:""} required disabled={busy}>
                <option value="">Chọn model bảng giá</option>
                {queueById.get(row.id)?.suggestions.map(name=><option key={name} value={name}>{name}</option>)}
              </select>
            </label>
            <button type="submit" className={styles.secondary} disabled={busy}>Xác nhận ghép</button>
          </form>:queueById.get(row.id)?.model||"—"}</td><td><strong>{queueById.get(row.id)?.model&&"Đã ghép · "}{queueStates[queueById.get(row.id)!.state]}</strong>
          {queueById.get(row.id)?.state==="blocked"&&<small>{queueById.get(row.id)?.issue}</small>}</td></>}</tr>)}</FeeToolTable>
      {!targets.length&&<p>Chưa có hồ sơ cần xử lý.</p>}
      {mode==="unmapped"&&feeAllows(actor,"UNMAPPED.MANAGE")&&<form className={styles.priceEdit} onSubmit={submit(async form=>{
        await feePost({action:"price-mapping",raw:form.get("raw"),target:form.get("target"),partner:form.get("partner"),program:""});setFeedback("Đã lưu cách ghép model.");await refreshModels();
      })}>
        <div className={styles.fields}>
          <label>Tên máy chưa ghép<input name="raw" list="unmapped-models" required/><datalist id="unmapped-models">{[...new Set(targets.map(row=>row.oldModel).filter(Boolean))].map(model=><option key={model}>{model}</option>)}</datalist></label>
          <label>Model trong bảng giá<input name="target" required/></label><label>Mã đối tác<input name="partner"/></label>
        </div><button className={styles.secondary} disabled={busy}>Lưu ghép model</button>
      </form>}
      {(mode==="batch"||feeAllows(actor,"RULES.RECALC"))&&<form className={styles.priceEdit} onSubmit={submit(batch)}>
        {mode==="batch"&&<div className={styles.fields}><FeeSupportFields/></div>}
        <button className={styles.primary} disabled={busy||!chosen.length}>{mode==="unmapped"?"Tính lại hồ sơ đã chọn":"Xác nhận hỗ trợ hồ sơ đã chọn"}</button>
      </form>}
      <Results rows={rows}/>
    </>}
    {mode==="sources"&&<>
      <p>Khi áp dụng tập tin mới, web lưu báo cáo Thưởng nóng theo tháng và chỉ giữ nguồn giao dịch mới nhất để tra. Phí lệch đã ghi vẫn coi được trong hồ sơ.</p>
      {feeAllows(actor,"SOURCES.UPLOAD")&&<form className={styles.priceEdit} onSubmit={submit(async form=>{
        const result=await upload("data-upload",form,120_000);setData(result);setFeedback("Đã kiểm tra và lưu nháp nguồn.");
      })}>
        <div className={styles.fields}><label>Tập tin Data TCDM<FeeFileInput name="file" accept=".csv,.tsv,.xlsx" disabled={busy} required/></label></div>
        <div className={styles.priceTools}><a className={`${styles.secondary} ${styles.download}`} href={endpoint+"?op=data-template"} download>Tải mẫu giao dịch</a>
          <button className={styles.primary} disabled={busy}>Kiểm tra và lưu nháp</button></div>
        {busy && <p className={styles.intro} role="status">Đang xử lý nguồn giao dịch. Xin chờ trong giây lát.</p>}
      </form>}
      {feeAllows(actor,"SOURCES.UPLOAD")&&<TradeinFeeImportGuide guide={feeDataGuide}/>}
      {data.sources?.map(item=><details className={styles.priceEdit} key={item.id}><summary className={styles.sourceSummary}>{item.name} · {item.rows.toLocaleString("vi-VN")} dòng · {({source:"Bản sao gốc",draft:"Nháp",published:"Đang áp dụng",archived:"Lịch sử",withdrawn:"Đã thu hồi"} as Record<string,string>)[item.state]}</summary>
        {feeAllows(actor,"SOURCES.EXPORT")&&<div className={styles.priceTools}><a className={`${styles.secondary} ${styles.download}`}
          href={endpoint+"?"+new URLSearchParams({op:"data-export",id:item.id})} download>Xuất Excel nguồn giao dịch</a></div>}
        <FeeToolTable head={["IMEI máy cũ","IMEI máy mới","Ngày xuất","Máy thu","Đối tác"]}>{item.preview.map((row,i)=><tr key={i}>
          <td>{row.oldImei||"—"}</td><td>{row.newImei||"—"}</td><td>{row.date}</td><td>{row.model}</td><td>{row.partner}</td>
        </tr>)}</FeeToolTable>
        <div className={styles.priceTools}>{(["publish","withdraw","discard"] as const).filter(change=>change==="publish"?["draft","archived"].includes(item.state)&&feeAllows(actor,"SOURCES.PUBLISH"):
          change==="withdraw"?item.state==="published"&&feeAllows(actor,"SOURCES.ROLLBACK"):item.state==="draft"&&feeAllows(actor,"SOURCES.UPLOAD")).map(change=>
          <button className={styles.secondary} key={change} disabled={busy} onClick={async()=>{
            if(change==="publish"&&!await uiConfirm("Áp dụng nguồn mới sẽ bỏ nguồn giao dịch trước sau khi lưu báo cáo Thưởng nóng. Bạn muốn áp dụng tập tin này?",{confirmLabel:"Áp dụng nguồn"}))return;
            void run(async()=>{
            setData(await feePost<Data>({action:"data",id:item.id,change}));setFeedback("Đã ghi nhận thay đổi nguồn.");
          });}}>{({publish:"Áp dụng nguồn",withdraw:"Thu hồi nguồn",discard:"Bỏ bản nháp"})[change]}</button>)}</div>
      </details>)}
    </>}
    {mode==="bonus"&&<>
      {feeAllows(actor,"HOTBONUS.MANAGE")&&<form key={edit?.id??"new"} className={styles.priceEdit} onSubmit={submit(async form=>{
        setData(await feePost<Data>({action:"bonus",change:"save",id:edit?.id,...Object.fromEntries(form),active:form.has("active")}));setEdit(null);setFeedback("Đã lưu mức thưởng.");
      })}>
        <div className={`${styles.fields} ${styles.filters}`}>
          <label>Mã đối tác<input name="partner" defaultValue={edit?.value.partner} required/></label>
          <label>Từ ngày<input name="from" type="date" defaultValue={edit?.value.from} required/></label><label>Đến ngày<input name="to" type="date" defaultValue={edit?.value.to} required/></label>
          {([["low","Giá thấp nhất (đồng)"],["high","Giá cao nhất (đồng)"],["bonus","Tiền thưởng (đồng)"]] as const).map(([key,label])=><label key={key}>{label}<input type="number" name={key} min="0" step="1" defaultValue={edit?.value[key]} required/></label>)}
          <label className={styles.fullField}>Ghi chú xuất báo cáo<input name="note" defaultValue={edit?.value.note}/></label>
        </div><label className={styles.checkField}><input name="active" type="checkbox" defaultChecked={edit?.value.active??true}/>Đang áp dụng</label>
        <div className={styles.priceTools}><button className={styles.primary} disabled={busy}>Lưu mức thưởng</button>{edit&&<button type="button" className={styles.secondary} onClick={()=>setEdit(null)}>Thêm mức khác</button>}</div>
      </form>}
      <FeeToolTable head={["Đối tác","Ngày hiệu lực","Khoảng giá","Thưởng","Tình trạng"]}>{data.rules?.map(({id,value})=><tr key={id}>
        <td>{value.partner}</td><td>{value.from} – {value.to}</td><td>{value.low.toLocaleString("vi-VN")} – {value.high.toLocaleString("vi-VN")}</td>
        <td>{money.format(value.bonus)}</td><td>{value.active?"Đang dùng":"Đã tắt"}
          {feeAllows(actor,"HOTBONUS.MANAGE")&&<div className={styles.priceTools}><button className={styles.caseLink} onClick={()=>setEdit({id,value})}>Sửa</button>
          <button className={styles.caseLink} onClick={async()=>{if(await uiConfirm("Xóa mức thưởng này khỏi danh sách?",{confirmLabel:"Xóa",danger:true}))void run(async()=>setData(await feePost<Data>({action:"bonus",change:"delete",id})));}}>Xóa</button></div>}</td></tr>)}</FeeToolTable>
      {feeAllows(actor,"HOTBONUS.EXPORT")&&<><div className={styles.fields}><label>Tháng tính thưởng<input type="month" value={month} onChange={event=>setMonth(event.target.value)}/></label></div>
        <p>Báo cáo tháng đã lưu vẫn tải được sau khi đổi nguồn giao dịch.</p>
        {month&&<a className={`${styles.primary} ${styles.download}`} download href={endpoint+"?op=bonus-report&period="+month}>Xuất thưởng nóng</a>}</>}
    </>}
    {mode==="password"&&<form className={styles.passwordCard} onSubmit={submit(async form=>{
      if(form.get("password")!==form.get("again"))throw new Error("Hai lần nhập mật khẩu mới chưa giống nhau.");
      await feePost({action:"password",currentPassword:form.get("currentPassword"),password:form.get("password")});window.location.reload();
    })}>
      <div className={styles.passwordCardIntro}>
        <span aria-hidden="true"><svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M7 10V7a5 5 0 0 1 10 0v3"/><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M12 14v3"/></svg></span>
        <div><strong>Bảo mật tài khoản</strong><p>Nhập mật khẩu hiện tại để xác nhận thay đổi.</p></div>
      </div>
      <div className={`${styles.fields} ${styles.passwordFields}`}>
        <div className={styles.passwordField}><label htmlFor="fee-pass-current">Mật khẩu hiện tại</label>
          <PasswordInput id="fee-pass-current" name="currentPassword" autoComplete="current-password" required/></div>
        <div className={styles.passwordField}><label htmlFor="fee-pass-new">Mật khẩu mới</label>
          <PasswordInput id="fee-pass-new" name="password" autoComplete="new-password" minLength={8} aria-describedby="fee-pass-help" required/>
          <small id="fee-pass-help">Ít nhất 8 ký tự, có chữ hoa và chữ số.</small></div>
        <div className={styles.passwordField}><label htmlFor="fee-pass-again">Nhập lại mật khẩu mới</label>
          <PasswordInput id="fee-pass-again" name="again" autoComplete="new-password" minLength={8} required/></div>
      </div>
      <button className={styles.primary} disabled={busy}>{busy?"Đang lưu…":"Lưu mật khẩu mới"}</button>
    </form>}
  </section>;
}
