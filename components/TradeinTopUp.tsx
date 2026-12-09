"use client";

import { useId, useState } from "react";
import { calculateTradeinQuote, formatTradeinMoney, formatTradeinRange, TRADEIN_GRADES,
  type NewTradeinProduct, type OldTradeinProduct, type TradeinGrade } from "@/lib/tradein-pricing";
import { calculateTradeinTopUp, formatTradeinSaleInput, parseTradeinSalePrice, type TopUp } from "@/lib/tradein-quote-calc";
import type { GradeDescriptions } from "@/lib/tradein-grade-guide";
import TradeinGradeInfo from "./TradeinGradeInfo";
import { drawTradeinQuote, shareTradeinQuote, type QuoteImageItem } from "@/lib/tradein-quote-image";
import styles from "./Tradein.module.css";

function rangeText(min: number, max: number) {
  return min === max ? formatTradeinMoney(min) : `${formatTradeinMoney(min)} – ${formatTradeinMoney(max)}`;
}

function topUpLine(topUp: TopUp) {
  if (topUp.kind === "pay") return { label: "Khách bù thêm", value: rangeText(topUp.min, topUp.max) };
  if (topUp.kind === "surplus") return { label: "Hoàn lại cho khách", value: rangeText(-topUp.max, -topUp.min) };
  return { label: "Khách bù (tùy kiểm tra máy)", value: `tối đa ${formatTradeinMoney(topUp.max)}` };
}

function TopUpResult({ topUp }: { topUp: TopUp }) {
  if (topUp.kind === "pay") return <div className={styles.topUpResult} data-kind="pay"><small>Khách bù thêm</small><strong>{rangeText(topUp.min, topUp.max)}</strong></div>;
  if (topUp.kind === "surplus") return <div className={styles.topUpResult} data-kind="surplus"><small>Hoàn lại cho khách</small><strong>{rangeText(-topUp.max, -topUp.min)}</strong></div>;
  return <div className={styles.topUpResult} data-kind="mixed"><small>Tùy kết quả kiểm tra máy</small>
    <strong>Bù tối đa {formatTradeinMoney(topUp.max)}</strong><span>hoặc hoàn lại khách tối đa {formatTradeinMoney(-topUp.min)}</span></div>;
}

export default function TradeinTopUp({ old, products, gradeGuide }: {
  old: OldTradeinProduct; products: NewTradeinProduct[]; gradeGuide: GradeDescriptions;
}) {
  const id = useId();
  const [grade, setGrade] = useState<TradeinGrade>(1);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [sharing, setSharing] = useState(false);
  const [shareNote, setShareNote] = useState("");
  const quotes = products.map(product => ({ product, quote: calculateTradeinQuote(old, product, grade) }));
  const best = products.length > 1 ? quotes.reduce<string | null>((winner, item) => {
    if (!item.quote) return winner;
    const current = quotes.find(entry => entry.product.id === winner)?.quote;
    return !current || item.quote.total.max > current.total.max ? item.product.id : winner;
  }, null) : null;
  const oldRange = old.ranges[grade];
  const shareable = quotes.filter(item => item.quote);
  async function share() {
    if (sharing || !shareable.length) return;
    setSharing(true); setShareNote("");
    try {
      const items: QuoteImageItem[] = shareable.map(({ product, quote }) => {
        const sale = parseTradeinSalePrice(prices[product.id] ?? "");
        return { model: product.model, support: formatTradeinRange(quote!.support, true), total: formatTradeinRange(quote!.total),
          sale: sale === null ? undefined : formatTradeinMoney(sale), result: sale === null ? undefined : topUpLine(calculateTradeinTopUp(sale, quote!.total)) };
      });
      const blob = await drawTradeinQuote({ oldModel: `${old.model}${old.storage ? ` · ${old.storage}` : ""}`, grade, oldPrice: formatTradeinRange(oldRange), items, createdAt: new Date() });
      const result = await shareTradeinQuote(blob);
      setShareNote(result === "downloaded" ? "Đã tải ảnh báo giá về máy. Mở Zalo và gởi ảnh này cho khách." : result === "shared" ? "Đã mở khung chia sẻ ảnh báo giá." : "");
    } catch (error) {
      setShareNote(error instanceof Error ? error.message : "Chưa tạo được ảnh báo giá.");
    } finally { setSharing(false); }
  }
  return <section className={styles.topUp} aria-labelledby={`${id}-title`}>
    <div className={styles.topUpHead}>
      <div><h3 id={`${id}-title`}>{products.length > 1 ? "So sánh máy mới và tiền khách bù" : "Tính tiền khách bù"}</h3>
        <p>Chọn loại máy cũ, nhập giá bán máy mới để ra số tiền khách cần bù.</p></div>
      <TradeinGradeInfo grade={grade} descriptions={gradeGuide} />
    </div>
    <div className={styles.gradePicker} role="group" aria-label="Loại máy cũ">
      {TRADEIN_GRADES.map(value => <button type="button" key={value} aria-pressed={grade === value} onClick={() => setGrade(value)}>Loại {value}</button>)}
    </div>
    <p className={styles.topUpOld}>Giá thu {old.model}{old.storage ? ` · ${old.storage}` : ""}, Loại {grade}: <b>{formatTradeinRange(oldRange)}</b></p>
    <div className={styles.topUpGrid} data-count={products.length}>
      {quotes.map(({ product, quote }) => {
        const raw = prices[product.id] ?? "";
        const sale = parseTradeinSalePrice(raw);
        const invalid = Boolean(raw) && sale === null;
        const inputId = `${id}-${product.id}`;
        return <article className={styles.topUpCard} key={product.id} data-best={best === product.id}>
          <header><b>{product.model}</b><small>{product.brand}</small>{best === product.id ? <span className={styles.bestTag}>Tổng cao nhất</span> : null}</header>
          {quote ? <>
            <dl>
              <div><dt>Trợ giá lên đời</dt><dd>{formatTradeinRange(quote.support, true)}</dd></div>
              <div className={styles.topUpTotal}><dt>Giá thu + trợ giá</dt><dd>{formatTradeinRange(quote.total)}</dd></div>
            </dl>
            <label className={styles.saleField} htmlFor={inputId}>Giá bán máy mới
              <span><input id={inputId} inputMode="numeric" autoComplete="off" placeholder="Thí dụ: 12.990.000" value={raw} aria-invalid={invalid}
                aria-describedby={`${inputId}-hint`} onChange={event => setPrices(current => ({ ...current, [product.id]: formatTradeinSaleInput(event.target.value) }))} /><i aria-hidden="true">₫</i></span>
              <small id={`${inputId}-hint`}>{invalid ? "Giá bán chưa hợp lệ (từ 100.000 ₫)." : "Nhập giá bán tại quầy, chỉ để tham khảo."}</small>
            </label>
            {sale !== null ? <TopUpResult topUp={calculateTradeinTopUp(sale, quote.total)} /> : <div className={styles.topUpResult} data-kind="empty"><small>Khách bù thêm</small><span>Nhập giá bán để tính</span></div>}
          </> : <p className={styles.topUpMissing}>Chưa đủ dữ liệu giá Loại {grade} để tính cho máy này.</p>}
        </article>;
      })}
    </div>
    <div className={styles.shareRow}>
      <button type="button" className={styles.shareButton} disabled={sharing || !shareable.length} onClick={() => void share()}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13"/></svg>
        {sharing ? "Đang tạo ảnh…" : "Gởi báo giá cho khách"}</button>
      <span role="status">{shareNote}</span>
    </div>
    <p className={styles.note}>Giá bán do nhân viên nhập. Giá thu cụ thể được xác định sau khi kiểm tra tình trạng máy.</p>
  </section>;
}
