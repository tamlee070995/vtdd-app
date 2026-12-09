"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { requestJson, clientErrorMessage, RequestJsonError } from "@/lib/client-request";
import type { TradeinFeeMode } from "@/lib/tradein-fee-calculator";
import { TRADEIN_GRADES } from "@/lib/tradein-fee-calculator";
import type { TradeinFeePreviewResult, TradeinFeePreviewTransaction } from "@/lib/tradein-fee-preview";
import { validFeeIdentifier, type FeeCaseView } from "@/lib/tradein-fee-workflow";
import { PmhModelPicker } from "./PmhFormFields";
import styles from "./TradeinFeePreview.module.css";
import FeeFileInput from "./FeeFileInput";

const titles = {
  difference: "Lệch phí · chọn model và loại thực tế",
  risk: "Chuyển rủi ro",
  return: "Xuất trả sản phẩm",
  shortage: "Xuất thiếu hụt",
} satisfies Record<TradeinFeeMode, string>;
const feeLabels = { recover: "Phí cần thu hồi", pay: "Khoản trả khách", none: "Không chênh lệch" } as const;
const vnd = new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" });
const day = (date: string) => date.split("-").reverse().join("/");
const url = "/api/tradein-fee/preview";

export type FeeSample = { imei: string; label: string; source: "demo" | "copy" };
export type FeeDraft = { item: FeeCaseView; transaction: TradeinFeePreviewTransaction };

export function FeeAmounts({ result }: { result: TradeinFeePreviewResult }) {
  if (result.mode !== "difference") return <>
    {result.mode !== "risk" && <p>{result.mode === "return" ? "Tổng tiền đã ghi nhận lúc thu" : "Giá niêm yết theo mã máy cũ và ngày xuất"} {vnd.format(result.beforeRounding)}</p>}
    <div className={styles.total}><span>{result.mode === "risk" ? "Phí còn lại sau khi chuyển rủi ro" : `Phí ${titles[result.mode].toLocaleLowerCase("vi")}`}</span><strong>{vnd.format(result.amount)}</strong></div>
  </>;
  return <>
    <table className={styles.breakdown}>
      <thead><tr><th scope="col">Khoản tiền</th><th scope="col">Lúc thu</th><th scope="col">Tính lại</th></tr></thead>
      <tbody>{([["Thu mua", "base"], ["Trợ giá hãng", "brand"], ["Trợ giá MWG", "mwg"], ["Tổng cộng", "total"]] as const)
        .map(([label, field]) => <tr key={field}><th scope="row">{label}</th><td>{vnd.format(result.original[field])}</td><td>{vnd.format(result.actual[field])}</td></tr>)}</tbody>
    </table>
    {result.brandBlocked && <p>Chương trình này không trợ giá hãng cho dòng máy đã chọn.</p>}
    <p>Chênh lệch trước khi làm tròn {vnd.format(Math.abs(result.rawDifference))}{result.rawDifference<0?" (giá trị thực tế thấp hơn ban đầu)":result.rawDifference>0?" (giá trị thực tế cao hơn ban đầu)":""}</p>
    <div className={styles.total}><span>{feeLabels[result.direction]}</span><strong>{vnd.format(result.amount)}</strong></div>
    {result.comparison && <p className={styles.comparison} data-match={result.comparison.matched}>
      <strong>{result.comparison.matched ? "Khớp hồ sơ đã lưu" : "Cần coi lại kết quả"}</strong> · Phí đã lưu {vnd.format(result.comparison.recordedAmount)}
    </p>}
  </>;
}

export default function TradeinFeePreview({ samples, draft, caseTab, onSaved }: { samples: FeeSample[]; draft: FeeDraft | null; caseTab:string; onSaved: (item: FeeCaseView) => void }) {
  const [imei, setImei] = useState(draft?.item.imei ?? "");
  const [transaction, setTransaction] = useState<TradeinFeePreviewTransaction | null>(draft?.transaction ?? null);
  const [mode, setMode] = useState<TradeinFeeMode>(draft?.item.mode ?? "difference");
  const [model, setModel] = useState(draft?.item.model ?? "");
  const [grade, setGrade] = useState(draft?.item.grade ?? "");
  const [result, setResult] = useState<TradeinFeePreviewResult | null>(draft?.item.calculation ?? null);
  const [busy, setBusy] = useState<"lookup" | "calculate" | "save" | null>(null);
  const locked = useRef(false);
  const saveOperation = useRef({ draftKey: "", operation: "" });
  const [editVersion, setEditVersion] = useState(0);
  const [note, setNote] = useState(draft?.item.note ?? "");
  const [categoryFirst, setCategoryFirst] = useState(draft?.item.categoryFirst ?? false);
  const [files, setFiles] = useState<File[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [saveError, setSaveError] = useState("");
  const [canCreatePending,setCanCreatePending]=useState(false);
  const [error, setError] = useState("");
  const selectedModel = transaction?.availableModels.find(item => item.name === model);
  const grades = selectedModel?.grades ?? [];
  const modelRequired=mode==="difference"&&Boolean(transaction?.availableModels.length);
  const gradeOptions=selectedModel?grades:transaction?.availableModels.length
    ? TRADEIN_GRADES.filter(value=>transaction.availableModels.some(item=>item.grades.includes(value)))
    : TRADEIN_GRADES.slice(0,5);
  const unavailableGrades = TRADEIN_GRADES.filter(value =>
    (value === "5+" || value === "6") && !gradeOptions.includes(value));
  const selectedPricePeriod=mode==="difference"&&grade==="6"?transaction?.gradeSixPeriod:transaction?.pricePeriod;
  const modelOptions = useMemo(()=>(transaction?.availableModels??[]).map(item=>item.name),[transaction]);
  const copied = samples.filter(sample => sample.source === "copy");
  const changeDraft = () => { setEditVersion(version => version + 1); setSaveError(""); };

  async function lookup(value: string, allowPending = false) {
    if (busy || draft) return;
    setSaveError("");
    setImei(value);
    setTransaction(null);
    setResult(null);
    setError("");
    setCanCreatePending(false);
    setBusy("lookup");
    try {
      const data = await requestJson<{success: boolean; transaction: TradeinFeePreviewTransaction}>(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "lookup", imei: value,allowPending }),
      });
      const lookup = data.transaction;
      setTransaction(lookup);
      const initial = lookup.availableModels.find(item => item.name === lookup.mappedModel);
      setModel(initial?.name ?? "");
      const suggested = lookup.suggestedGrade;
      setGrade(initial?.grades.some(value=>value===suggested) ? suggested
        : initial?.grades[0] ?? (suggested==="5+"||suggested==="6"?"":suggested));
      setMode("difference");
    } catch (cause) {
      setError(clientErrorMessage(cause));
      setCanCreatePending(cause instanceof RequestJsonError&&cause.code==="FEE_TRANSACTION_MISSING");
    } finally {
      setBusy(null);
    }
  }

  async function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transaction || locked.current) return;
    locked.current = true;
    setError("");
    setResult(null);
    setBusy("calculate");
    try {
      const data = await requestJson<{success: boolean; result: TradeinFeePreviewResult}>(url, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({action: "calculate", imei: transaction.imei, mode, model, grade,caseId:draft?.item.id}),
      });
      setResult(data.result);
    } catch (cause) {
      setError(clientErrorMessage(cause));
    } finally {
      locked.current = false;
      setBusy(null);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transaction || locked.current) return;
    if (files.length + (draft?.item.attachments.length ?? 0) - removed.length > 3) {
      setSaveError("Mỗi hồ sơ nhận tối đa 3 tập tin.");
      return;
    }
    locked.current = true;
    setBusy("save");
    setSaveError("");
    const draftKey = `${transaction.imei}/${editVersion}`;
    if (saveOperation.current.draftKey !== draftKey) saveOperation.current = { draftKey, operation: crypto.randomUUID() };
    const form = new FormData();
    form.set("case", JSON.stringify({ id: draft?.item.id, revision: draft?.item.revision, imei: transaction.imei,
      operation: saveOperation.current.operation, mode, model, grade, note, categoryFirst }));
    files.forEach(file => form.append("evidence", file));
    removed.forEach(id => form.append("remove", id));
    try {
      const data = await requestJson<{success: boolean; case: FeeCaseView}>(url, { method: "POST",headers:{"X-Fee-Case-Tab":caseTab}, body: form });
      onSaved(data.case);
    } catch (cause) { setSaveError(clientErrorMessage(cause)); }
    finally { locked.current = false; setBusy(null); }
  }

  return <>
    <section className={styles.panel} aria-labelledby="fee-lookup">
      <h2 id="fee-lookup">1. Tra giao dịch</h2>
      <p className={styles.intro}>Tra theo IMEI hoặc số sê ri máy thu cũ, rồi chọn hình thức xử lý.</p>
      <form className={styles.lookup} onSubmit={event => { event.preventDefault(); void lookup(imei); }}>
        <label><span>IMEI / Sê ri <span className={styles.required} aria-hidden="true">*</span></span>
          <input value={imei} autoComplete="off" spellCheck={false} maxLength={20} required disabled={Boolean(busy) || Boolean(draft)}
            placeholder="Nhập IMEI hoặc số sê ri" onChange={event => {
              setImei(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""));
              setTransaction(null); setResult(null); setError("");
            }} />
        </label>
        {!draft && <button className={styles.primary} disabled={Boolean(busy) || !validFeeIdentifier(imei)}>{busy === "lookup" ? "Đang tra…" : "Tra thông tin"}</button>}
      </form>
      {!draft && [
        {label:"Bản sao hồ sơ · IMEI đã thay", items:copied},
        {label:"Ca mẫu", items:samples.filter(sample => sample.source === "demo")},
      ].filter(group => group.items.length).map(group => <div key={group.label} className={styles.sampleGroup}>
        <span>{group.label}</span>
        <div className={styles.samples} aria-label={group.label}>
          {group.items.map(sample => <button className={styles.secondary} key={sample.imei} disabled={Boolean(busy)}
            aria-pressed={transaction?.imei === sample.imei} onClick={() => void lookup(sample.imei)}>{sample.label}</button>)}
        </div>
      </div>)}
      {error && !transaction && <div className={styles.error} role="alert">{error}{!draft&&canCreatePending&&validFeeIdentifier(imei)&&
        <div className={styles.priceTools}><button type="button" className={styles.secondary} onClick={()=>void lookup(imei,true)}>Lập hồ sơ chờ dữ liệu</button></div>}</div>}
      {transaction?.pending&&<p className={styles.mapping}>Chưa có giao dịch phù hợp. Hồ sơ sẽ chờ Ngành hàng bổ túc dữ liệu.</p>}
      {transaction && !transaction.pending && <div className={styles.transaction}>
        <h3>Máy thu cũ · {transaction.oldModel}</h3>
        {transaction.historical && <p>Dữ liệu giao dịch lấy từ hồ sơ đã lưu.</p>}
        {transaction.matchedBy==="new"&&<p className={styles.mapping}>Đã tìm theo IMEI máy mới. Xin coi lại máy thu cũ của giao dịch bên dưới.</p>}
        <dl className={styles.facts}>
          <div><dt>IMEI máy cũ</dt><dd>{transaction.oldImei || "Chưa có"}</dd></div>
          <div><dt>IMEI máy mới</dt><dd>{transaction.newImei || "Chưa có"}</dd></div>
          <div><dt>Ngày xuất</dt><dd>{day(transaction.date)}</dd></div>
          <div><dt>Loại ghi nhận</dt><dd>Loại {transaction.oldGrade}</dd></div>
          <div><dt>Chương trình</dt><dd>{transaction.program}</dd></div>
          <div><dt>Đối tác</dt><dd>{transaction.partnerName || transaction.partner || "Chưa có đối tác"}</dd></div>
          <div><dt>Tổng thu ban đầu</dt><dd>{vnd.format(transaction.original.base + transaction.original.brand + transaction.original.mwg)}</dd></div>
          <div><dt>Bảng giá áp dụng</dt><dd>{selectedPricePeriod?.from ? `${day(selectedPricePeriod.from)} – ${day(selectedPricePeriod.to)}` : "Chưa có bảng giá đúng ngày xuất"}</dd></div>
          {transaction.newModel && <div><dt>Máy mới đổi lên</dt><dd>{transaction.newModel}</dd></div>}
          {transaction.warehouse && <div><dt>Kho nhập đổi</dt><dd>{transaction.warehouse}</dd></div>}
          {transaction.inspection && <div><dt>Phiếu kiểm định</dt><dd>{transaction.inspection}</dd></div>}
        </dl>
      </div>}
    </section>
    {transaction && <section className={styles.panel} aria-labelledby="fee-transaction">
      <h2 id="fee-transaction">2. Khai báo thực tế</h2>
      {transaction.mappedModel&&<p className={styles.mapping}>{transaction.mappingSource === "record" ? "Model đã ghi trên hồ sơ" :
        transaction.mappingSource === "mapping" ? "Model ghép từ bảng giá" : "Model từ giao dịch"} <strong>{transaction.mappedModel}</strong></p>}
      <form onSubmit={calculate}>
        <div className={styles.fields}>
          <label className={styles.fullField}>Hình thức xử lý<select value={mode} disabled={Boolean(busy)} onChange={event => { changeDraft(); setMode(event.target.value as TradeinFeeMode); setResult(null); setError(""); }}>
            {Object.entries(titles).filter(([value]) => value !== "risk" || transaction.riskTransferAllowed !== false)
              .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          {mode === "difference" && <>
            <PmhModelPicker label="Model thực tế / model bảng giá" models={modelOptions} value={model} placeholder="Gõ tên máy để tìm"
              disabled={Boolean(busy)} required={modelRequired} onValue={next => {
              const nextGrades = transaction.availableModels.find(item => item.name === next)?.grades ?? [];
              changeDraft(); setModel(next); setGrade(nextGrades.some(value => value === grade) ? grade : nextGrades[0] ?? ""); setResult(null);
            }}/>
            <label>Loại thực tế<select value={grade} disabled={Boolean(busy)}
              aria-describedby={unavailableGrades.length ? "fee-special-grades-note" : undefined}
              onChange={event => { changeDraft(); setGrade(event.target.value); setResult(null); }}>
              <option value="">Chọn loại</option>
              {TRADEIN_GRADES.filter(value => gradeOptions.includes(value) || unavailableGrades.includes(value)).map(value =>
                <option key={value} value={value} disabled={unavailableGrades.includes(value)}>
                  Loại {value}{unavailableGrades.includes(value) ? " · Chưa có giá" : ""}
                </option>)}
            </select>
              {unavailableGrades.length > 0 && <span id="fee-special-grades-note" className={styles.intro}>
                Bảng giá theo ngày xuất và đối tác chưa có giá {unavailableGrades.map(value => `Loại ${value}`).join(" và ")}{model ? " cho model đã chọn" : ""}.
              </span>}
            </label>
          </>}
        </div>
        {mode === "shortage" && !transaction.hasListPrice && <p className={styles.mapping}>Bản sao chưa có giá niêm yết cho mã máy cũ vào ngày xuất.</p>}
        {error && <div className={styles.error} role="alert">{error}</div>}
        <div className={styles.actions}><button className={styles.primary} disabled={Boolean(busy) || transaction.pending ||
          (mode === "shortage" && !transaction.hasListPrice) || (mode === "difference" && !grades.some(value => value === grade))}>{busy === "calculate" ? "Đang tính…" : "Xem trước phí"}</button></div>
      </form>
    </section>}
    {result && <section className={styles.panel} aria-labelledby="fee-result" aria-live="polite">
      <h2 id="fee-result">3. Xem trước kết quả</h2>
      <FeeAmounts result={result}/>
    </section>}
    {transaction && <section className={styles.panel} aria-labelledby="fee-evidence">
      <h2 id="fee-evidence">Ghi chú và chứng từ</h2>
      <form onSubmit={save}>
        <div className={styles.fields}>
          <label className={styles.fullField}>Ghi chú Phòng bảo hành<textarea rows={3} maxLength={2000} value={note} disabled={Boolean(busy)}
            onChange={event=>{changeDraft();setNote(event.target.value);}}/></label>
          <label className={styles.fullField}>Hình hoặc chứng từ<FeeFileInput multiple accept="image/jpeg,image/png,image/webp,application/pdf"
            disabled={Boolean(busy)} onChange={event=>{changeDraft();setFiles(Array.from(event.currentTarget.files ?? []));}}/></label>
        </div>
        <p className={styles.intro}>Tối đa 3 tập tin JPG, PNG, WebP hoặc PDF, mỗi tập tin 4 MB.</p>
        {draft?.item.attachments.map(file => <div className={styles.existingFile} key={file.id}>
          <span>{file.name}</span>{draft.item.status === "draft" && <label className={styles.checkField}>
            <input type="checkbox" disabled={Boolean(busy)} checked={removed.includes(file.id)} onChange={event=>{
              changeDraft();setRemoved(event.target.checked ? [...removed, file.id] : removed.filter(id=>id!==file.id));
            }}/> Bỏ khỏi bản nháp
          </label>}
        </div>)}
        <label className={styles.checkField}><input type="checkbox" checked={categoryFirst} disabled={Boolean(busy)}
          onChange={event=>{changeDraft();setCategoryFirst(event.target.checked);}}/> Xin Ngành hàng coi trước khi chuyển Đối tác</label>
        {saveError && <div className={styles.error} role="alert">{saveError}</div>}
        <div className={styles.actions}>
          <button className={styles.primary} disabled={Boolean(busy) || (mode === "difference" && (!grade||modelRequired&&!model))}>{busy === "save" ? "Đang lưu…" :
            draft?.item.status === "supplement" ? "Lưu bổ túc" : draft?.item.status&&draft.item.status!=="draft"?"Lưu hồ sơ":"Lưu nháp"}</button>
        </div>
      </form>
    </section>}
  </>;
}
