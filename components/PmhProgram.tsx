"use client";

import { useCallback, useEffect, useState } from "react";
import { clientErrorMessage, requestJson } from "@/lib/client-request";
import type { PmhCycleDates } from "@/lib/pmh-cycle";
import { parseDelimitedImport } from "@/lib/staff-import";
import PmhAdminFile, { pmhCsv, selectedPmhUpload, type PmhFileSelection } from "./PmhAdminFile";
import admin from "./PmhAdmin.module.css";
import styles from "./PmhWorkspace.module.css";

type CycleSummary = PmhCycleDates & { storeCount: number; employeeCount: number; status: string; purgedCount?: number; purgedAt?: string };
type Stock = { denomination: string; state: "available" | "used" | "held"; count: number };
type Mutate = (data: Record<string, unknown>) => Promise<false | { skippedRows?: number[] }>;
const statuses: Record<string, string> = { open: "Đang nhận hồ sơ", upcoming: "Chưa tới giờ mở", "daily-closed": "Ngoài giờ nhận hồ sơ", ended: "Đã kết thúc" };
const blank: PmhCycleDates = { month: "", start: "", end: "", dailyStart: "", dailyEnd: "" };
const stateNames = { available: "Còn cấp được", used: "Đã cấp", held: "Đang giữ" };
const number = (value: number) => value.toLocaleString("vi-VN");
function displayTime(value: string) {
  const [year, month, day, time] = value.split(/[-T]/);
  return `${day}/${month}/${year} ${time}`;
}

export default function PmhProgram({ mutate, busy, active }: { mutate: Mutate; busy: boolean; active: boolean }) {
  const [cycle, setCycle] = useState<CycleSummary | null>(null);
  const [stock, setStock] = useState<Stock[]>([]);
  const [dates, setDates] = useState(blank);
  const [storeFile, setStoreFile] = useState<PmhFileSelection>();
  const [employeeFile, setEmployeeFile] = useState<PmhFileSelection>();
  const [pinFile, setPinFile] = useState<PmhFileSelection>();
  const [carryMonth, setCarryMonth] = useState("");
  const [importText, setImportText] = useState("");
  const [skippedRows, setSkippedRows] = useState<number[]>([]);
  const [edit, setEdit] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await requestJson<{ success: boolean; cycle: CycleSummary | null; stock: Stock[] }>("/api/pmh?op=monthly");
      setCycle(result.cycle);
      setStock(result.stock);
      setReady(true);
      setError("");
    } catch (cause) { setError(clientErrorMessage(cause)); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  function startEdit(next: PmhCycleDates) {
    setDates(next);
    setError("");
    setStoreFile(undefined);
    setEmployeeFile(undefined);
    setEdit(true);
  }

  const blocked = !active || busy;
  const newMonth = !cycle || dates.month !== cycle.month;
  const stores = selectedPmhUpload(storeFile);
  const employees = selectedPmhUpload(employeeFile);
  const pinUpload = selectedPmhUpload(pinFile);
  const canSave = !blocked && (!storeFile || stores) && (!employeeFile || employees) && (!newMonth || (stores && employees));
  const canImport = !blocked && (pinFile ? !!pinUpload : !!importText.trim());

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) return;
    setError("");
    if (await mutate({ action: "monthly", expected: cycle?.month ?? "", dates, storeFile: stores, employeeFile: employees })) {
      setEdit(false);
      setStoreFile(undefined);
      setEmployeeFile(undefined);
      await load();
    }
  }

  async function importStock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canImport) return;
    setError("");
    try {
      const codes = pinUpload ? undefined : parseDelimitedImport(importText)
        .filter(row => !/^pincode$/i.test(row[0]))
        .map(([pin, second, third]) => ({ pin, denomination: third ?? second ?? "" }));
      const result = await mutate({ action: "import", file: pinUpload, codes, month: cycle?.month ?? "", moveFromLegacy: !!cycle && carryMonth === cycle.month });
      if (result) {
        setSkippedRows(result.skippedRows ?? []);
        setPinFile(undefined);
        setCarryMonth("");
        setImportText("");
        await load();
      }
    } catch (cause) { setError(clientErrorMessage(cause)); }
  }

  const states = Object.keys(stateNames) as Stock["state"][];
  const totals = { available: 0, used: 0, held: 0 };
  const byDenomination = new Map<string, typeof totals>();
  for (const row of stock) {
    totals[row.state] += row.count;
    const counts = byDenomination.get(row.denomination) ?? { available: 0, used: 0, held: 0 };
    counts[row.state] += row.count;
    byDenomination.set(row.denomination, counts);
  }
  return <>
    {error && <div className={styles.warning} role="alert">{error} <button type="button" className={styles.secondary} onClick={() => { setError(""); void load(); }}>Tải lại</button></div>}
    <section className={styles.panel}>
      <header className={admin.sectionHead}>
        <div><h2>Thời gian chương trình và danh sách tháng</h2>
          {ready && !cycle && <p className={admin.hint}>Công cụ đang dùng lịch và danh sách hiện tại. Đợt theo tháng có kho riêng.</p>}</div>
        {ready && !edit && <button type="button" className={cycle ? styles.secondary : styles.primary} disabled={blocked}
          onClick={() => startEdit(cycle && cycle.status !== "ended" ? cycle : blank)}>
          {!cycle ? "Thiết lập đợt theo tháng" : cycle.status === "ended" ? "Mở đợt tháng mới" : "Sửa lịch hoặc thay danh sách"}
        </button>}
      </header>
      {!ready ? <p className={admin.hint} role="status">Đang đọc đợt PMH…</p> : cycle && !edit &&
        <dl className={styles.details}>
          <div><dt>Tháng</dt><dd>{cycle.month.slice(5)}/{cycle.month.slice(0, 4)}</dd></div>
          <div><dt>Tình trạng</dt><dd>{statuses[cycle.status]}</dd></div>
          <div><dt>Thời gian chạy</dt><dd>{displayTime(cycle.start)} đến {displayTime(cycle.end)}</dd></div>
          <div><dt>Giờ nhận hồ sơ mỗi ngày</dt><dd>{cycle.dailyStart ? `${cycle.dailyStart} đến ${cycle.dailyEnd}` : "Cả ngày"}</dd></div>
          <div><dt>Danh sách tháng</dt><dd>{number(cycle.employeeCount)} nhân viên · {number(cycle.storeCount)} siêu thị</dd></div>
          {cycle.purgedAt && <div><dt>Đã dọn kho</dt><dd>{number(cycle.purgedCount ?? 0)} mã</dd></div>}
        </dl>
      }
      {!cycle && edit && <p className={styles.warning}>Khi lưu đợt đầu tiên, công cụ chuyển sang lịch mới. Xin xử lý hồ sơ đang chờ của kho trước đó trước khi chuyển.</p>}
      {edit && <form className={admin.setupForm} onSubmit={save}>
        <label className={`${styles.field} ${admin.monthField}`}>Tháng chạy<input required type="month" lang="vi-VN" value={dates.month} disabled={blocked || Boolean(cycle && cycle.status !== "ended")}
          onChange={e => setDates({ ...dates, month: e.target.value, start: "", end: "" })}/></label>
        <div className={admin.pair}>
          {([
            { title:"Thời gian chạy đợt", fields:[["start","Bắt đầu đợt"],["end","Kết thúc đợt"]], time:false },
            { title:"Giờ nhận hồ sơ mỗi ngày", fields:[["dailyStart","Giờ mở mỗi ngày"],["dailyEnd","Giờ đóng mỗi ngày"]], time:true },
          ] as const).map(group => <fieldset className={admin.fieldGroup} key={group.title}>
            <legend>{group.title}</legend>
            <div className={admin.pair}>{group.fields.map(([key,label]) => <label className={styles.field} key={key}>{label}
              <input required={!group.time} type={group.time ? "time" : "datetime-local"} lang="vi-VN" disabled={blocked}
                value={dates[key]} onChange={e => setDates({ ...dates, [key]: e.target.value })}/>
            </label>)}</div>
            <p className={admin.hint}>{group.time ? "Để trống cả hai ô nếu nhận hồ sơ cả ngày." : "Theo giờ Việt Nam. Hết đợt, hệ thống ngưng cấp và dọn kho. Mã đã cấp vẫn tra được trong hồ sơ."}</p>
          </fieldset>)}
        </div>
        <div className={admin.pair}>
          <div className={admin.uploadCard}>
            <PmhAdminFile label="Danh sách siêu thị" required={newMonth} disabled={blocked} file={storeFile} onChange={setStoreFile}/>
            <p className={admin.hint}>Cột Mã ST, Tên ST và Event. Ghi Event cho siêu thị tham gia Event. Giữ mã ở dạng văn bản.</p>
            <a className={admin.linkButton} href={pmhCsv("Mã ST,Tên ST,Event\r\n")} download="mau-sieu-thi-pmh.csv">Tải mẫu siêu thị</a>
          </div>
          <div className={admin.uploadCard}>
            <PmhAdminFile label="Danh sách nhân viên" required={newMonth} disabled={blocked} file={employeeFile} onChange={setEmployeeFile}/>
            <p className={admin.hint}>Cột Mã NV, Tên NV và Mã ST. Mã ST phải có trong danh sách siêu thị. Giữ mã ở dạng văn bản.</p>
            <a className={admin.linkButton} href={pmhCsv("Mã NV,Tên NV,Mã ST\r\n")} download="mau-nhan-vien-pmh.csv">Tải mẫu nhân viên</a>
          </div>
        </div>
        <div className={admin.actions}><button type="button" className={styles.secondary} disabled={blocked} onClick={() => setEdit(false)}>Trở lại</button>
          <button className={styles.primary} disabled={!canSave}>Lưu đợt PMH</button></div>
      </form>}
    </section>
    <section className={styles.panel}>
      <header className={admin.sectionHead}><div><h2>Kho phiếu mua hàng</h2>
        <p className={admin.hint}>{!ready ? "Đang đọc kho mã…" : cycle ? `Kho đợt ${cycle.month.slice(5)}/${cycle.month.slice(0, 4)}` : "Kho trước khi dùng đợt theo tháng"}</p></div>
      </header>
      {ready && <dl className={admin.stockStats} aria-label="Số lượng mã trong kho">{states.map(state =>
        <div className={admin.metric} data-state={state} key={state}><dt>{stateNames[state]}</dt><dd>{number(totals[state])}</dd></div>)}</dl>}
      {ready && <div className={admin.stockTools}>
      {byDenomination.size > 0 && <details className={admin.disclosure}><summary>Coi số mã theo mệnh giá</summary>
        <div className={`${admin.foldBody} ${admin.tableScroll}`}><table className={admin.stockTable}>
          <thead><tr><th scope="col">Mệnh giá</th>{states.map(state => <th scope="col" key={state}>{stateNames[state]}</th>)}</tr></thead>
          <tbody>{[...byDenomination].map(([denomination, counts]) =>
            <tr key={denomination}><td>{denomination}</td>{states.map(state => <td key={state}>{number(counts[state])}</td>)}</tr>)}</tbody>
        </table></div>
      </details>}
      {cycle?.status !== "ended" && <details className={admin.disclosure}><summary>Nạp mã PMH</summary><div className={admin.foldBody}>
        <p className={admin.hint}>Tập tin XLSX, CSV hoặc TSV, tối đa 4 MB và 10 ngàn mã mỗi lượt. Giữ Pincode ở dạng văn bản. Cột Mệnh giá ghi cả hậu tố, thí dụ 300K MNDS, 300K CGIA, 300K MNDS-event hoặc 300K CGIA-event. Mã đã có hoặc từng cấp sẽ được bỏ qua.</p>
        <a className={admin.linkButton} href={pmhCsv("Pincode,Mệnh giá\r\n")} download="mau-kho-pmh.csv">Tải mẫu kho mã</a>
        <form className={admin.importForm} onSubmit={importStock}>
          <PmhAdminFile label="Tập tin kho mã" file={pinFile} disabled={blocked} onChange={setPinFile}/>
          {!pinFile && <label className={styles.field}>Hoặc dán hai cột mã và mệnh giá<textarea rows={4} value={importText} disabled={blocked} onChange={e => setImportText(e.target.value)}/></label>}
          {cycle && <label className={styles.check}>
            <input type="checkbox" checked={carryMonth === cycle.month} disabled={blocked} onChange={event => setCarryMonth(event.target.checked ? cycle.month : "")}/>
            Chuyển mã chưa cấp từ kho cũ vào đợt này nếu trùng mã và mệnh giá
          </label>}
          <div className={admin.actions}><button className={styles.primary} disabled={!canImport}>Nạp mã vào kho</button></div>
        </form>
        {skippedRows.length>0 && <a className={admin.linkButton}
          href={pmhCsv("Thứ tự dòng dữ liệu bị bỏ qua (không tính tiêu đề)\r\n"+skippedRows.join("\r\n"))} download="dong-ma-pmh-bi-bo-qua.csv">Tải danh sách dòng bị bỏ qua</a>}
      </div></details>}
      </div>}
    </section>
  </>;
}
