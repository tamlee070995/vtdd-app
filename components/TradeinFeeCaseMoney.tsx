"use client";

import { useState, type ReactNode } from "react";
import type { FeeActor, FeeCaseView } from "@/lib/tradein-fee-workflow";
import { feeDecisionLabels } from "@/lib/tradein-fee-workflow";
import { copyFeeSummaryImage, type FeeShareCard } from "@/lib/tradein-fee-share-image";
import styles from "./TradeinFeePreview.module.css";

const money=new Intl.NumberFormat("vi-VN",{style:"currency",currency:"VND"});

function priceCards(item:FeeCaseView):FeeShareCard[] {
  const result=item.calculation;
  if(result?.mode!=="difference") return [];
  return [
    {title:"Giá trị máy thu vào ban đầu",rows:[
      {label:"Máy thu",value:item.oldModel||"—"},
      {label:"Loại ban đầu",value:item.oldGrade?"Loại "+item.oldGrade:"—"},
      {label:"Giá xác",value:money.format(result.original.base)},
      {label:"Hãng hỗ trợ",value:money.format(result.original.brand)},
      {label:"MWG hỗ trợ",value:money.format(result.original.mwg)},
      {label:"Tổng ban đầu",value:money.format(result.original.total)},
    ]},
    {title:"Giá trị máy thực tế",rows:[
      {label:"Model thực tế",value:item.model||"—"},
      {label:"Loại thực tế",value:item.grade?"Loại "+item.grade:"—"},
      {label:"Giá xác",value:money.format(result.actual.base)},
      {label:"Hãng hỗ trợ",value:money.format(result.actual.brand)},
      {label:"MWG hỗ trợ",value:money.format(result.actual.mwg)},
      {label:"Tổng thực tế",value:money.format(result.actual.total)},
    ]},
  ];
}

export default function TradeinFeeCaseMoney({item,actor,busy,editingRecovery,onEditRecovery,children}:{
  item:FeeCaseView;actor:FeeActor;busy:boolean;editingRecovery:boolean;onEditRecovery:()=>void;children?:ReactNode;
}) {
  const [copyStatus,setCopyStatus]=useState("");
  const [copying,setCopying]=useState(false);
  const cards=priceCards(item);
  const calculation=item.calculation;
  const remaining=item.settlement?.remaining??calculation?.amount??0;
  const refund=calculation?.mode==="difference"&&calculation.direction==="pay";
  const label=refund?"Khoản trả khách":"Phí lệch gốc / Phí xử lý cuối";
  const canSeeRecovery=item.recovery!==undefined;
  const recovery=item.recovery??[];
  const totalToCollect=Math.max(0,Math.round(remaining));
  const baseShare=recovery.length?Math.floor(totalToCollect/recovery.length):0;
  const remainder=recovery.length?totalToCollect%recovery.length:0;
  const people=recovery.map(({code,name},index)=>{
    const description=name?code+" · "+name:code;
    return recovery.length>1?description+" ("+money.format(baseShare+Number(index<remainder))+")":description;
  });
  const detail=calculation?[
    "Gốc "+money.format(calculation.amount),
    item.settlement?"Còn lại "+money.format(remaining):"Tạm tính "+money.format(remaining),
  ].join(" · "):"";
  const specialLabel=calculation?.mode==="return"?"Tổng tiền đã ghi lúc thu":
    calculation?.mode==="shortage"?"Giá niêm yết theo ngày xuất":"Phí sau khi chuyển rủi ro";
  async function copy() {
    setCopying(true);setCopyStatus("");
    try {
      setCopyStatus(await copyFeeSummaryImage({number:item.title,imei:item.oldImei||item.imei,cards,amount:money.format(remaining),amountLabel:label,
        details:[detail,...(people.length?people.map(person=>"Nhân viên chịu phí · "+person):[])]}));
    } catch {
      setCopyStatus("Chưa sao chép được hình. Xin thử lại.");
    } finally {
      setCopying(false);
    }
  }

  return <section className={styles.panel}>
    <h2>Phí đã ghi trên hồ sơ</h2>
    {cards.length>0&&<div className={styles.feeCards}>{cards.map((card,index)=>
      <section key={card.title} className={styles.feeCard} data-actual={index===1}>
        <h3>{card.title}</h3>
        <dl>{card.rows.map(({label,value})=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </section>
    )}</div>}
    {!calculation&&<p>{item.calculationIssue||"Chưa tính được phí."}</p>}
    {calculation&&calculation.mode!=="difference"&&<p>{specialLabel} <strong>{money.format(calculation.beforeRounding)}</strong></p>}
    {(calculation||canSeeRecovery)&&<div className={styles.feeCaseTotal}>
      <div>
        <h3>{label}</h3>
        {canSeeRecovery&&<div className={styles.recoveryInfo}>
          <strong>Mã NV chịu phí</strong>
          <span>{people.length?people.join(" • "):"Chưa xác định"}</span>
          {item.canEditRecovery&&<button type="button" className={styles.secondary} aria-expanded={editingRecovery} disabled={busy} onClick={onEditRecovery}>Sửa mã NV truy thu</button>}
        </div>}
        {detail&&<p>{detail}</p>}
      </div>
      {calculation&&<strong className={styles.feeCaseNumber}>{money.format(remaining)}</strong>}
    </div>}
    {calculation?.mode==="difference"&&<p className={styles.feeFootnote}>
      Chênh lệch trước khi làm tròn {money.format(Math.abs(calculation.rawDifference))}{calculation.rawDifference<0?" (giá trị thực tế thấp hơn ban đầu)":calculation.rawDifference>0?" (giá trị thực tế cao hơn ban đầu)":""}.
      {calculation.brandBlocked&&" Chương trình này không trợ giá hãng cho dòng máy đã chọn."}
    </p>}
    {item.settlement&&<p className={styles.mapping}>
      <strong>{item.settlement.decision==="complete"?"Đã hoàn tất":feeDecisionLabels[item.settlement.decision]}</strong>
      {" · Đã hỗ trợ "}{money.format(item.settlement.supported)}
    </p>}
    {children}
    {calculation&&actor.role!=="partner"&&<div className={styles.copyActions}>
      {copyStatus&&<p role="status">{copyStatus}</p>}
      <button type="button" className={styles.primary} disabled={copying||busy} onClick={()=>void copy()}>{copying?"Đang tạo hình…":"Sao chép hình gởi cửa hàng"}</button>
    </div>}
  </section>;
}

