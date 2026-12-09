import { readFileSync, statSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import {
  calculateTradeinDifference, calculateTradeinSettlement, TRADEIN_GRADES,
  type TradeinFeeMode, type TradeinFeeResult, type TradeinGrade, type TradeinMoneyParts,
} from "./tradein-fee-calculator";
import { activeFeePricing, feeAppleModel, feePriceHistory, feeRuleKey, matchFeeModel, outsideFeePriceRetention } from "./tradein-fee-price-store";
import { tradeinFeeDatabase } from "./tradein-fee-db";
import { putRecord, record, records } from "./tradein-fee-system";
import { tradeinFeeLive } from "./tradein-fee-mode";
import { normalizeFeeIdentifier, validFeeIdentifier } from "./tradein-fee-workflow";
import { feePriceKey, feeProgramCode, feeSourcePriceKey, gradeKeys, type FeeListedPrice as PreviewListPrice, type FeePriceBook as PreviewPrice,
  type FeePriceDetail, type FeePriceVersion, type FeeProgramRule as PreviewRule } from "./tradein-fee-price-types";

type EffectiveRange = { from: string; to: string };
export type PreviewTransaction = {
  imei: string;
  label: string;
  date: string;
  sourceUtcDate?: string;
  program: string;
  partner: string;
  partnerName?: string;
  oldImei?: string;
  newImei?: string;
  primaryImei?: string;
  identifiers?: string[];
  warehouse?: string;
  inspection?: string;
  creator?: string;
  historical?: boolean;
  oldModel: string;
  oldGrade: TradeinGrade;
  sku: string;
  original: TradeinMoneyParts;
  newModel?: string;
  mappedModel?: string;
  riskTransferAllowed?: boolean;
  reference?: { model: string; grade: TradeinGrade; actual: TradeinMoneyParts; amount: number; direction: "recover" | "pay" | "none"; date?: string; partner?: string };
};
export type FeeTransactionIdentity = Pick<PreviewTransaction,"date"|"partner"|"oldModel">;
export type FeeCaseDevices = {oldImei:string;newModel:string;hasNewDevice:boolean};

export function feeTransactionDevices({oldImei,newImei,newModel}: {oldImei:string;newImei:string;newModel?:string}): FeeCaseDevices {
  const model=newModel?.trim()??"";
  const actualModel=/^(?:[-–—]+|0|N\/?A)$/i.test(model)?"":model;
  return {oldImei,newModel:actualModel,hasNewDevice:Boolean(actualModel||newImei!==oldImei&&validFeeIdentifier(newImei))};
}
type PreviewDataset = {
  full?: boolean;
  transactions: PreviewTransaction[];
  prices: PreviewPrice[];
  rules: PreviewRule[];
  listPrices: PreviewListPrice[];
};
const firstPartner = "Đối tác 01";
const secondPartner = "Đối tác 02";
const transactions: PreviewTransaction[] = [
  { imei: "000000010000008", label: "Máy Android · bảng 6 loại", date: "2026-10-31", program: "CT-A", partner: firstPartner,
    oldModel: "Galaxy A55 128 GB", oldGrade: "2", sku: "MẪU-A55", original: { base: 2_410_500, brand: 300_000, mwg: 150_000 } },
  { imei: "000000020000006", label: "Máy Apple · chương trình riêng", date: "2026-11-01", program: "CT-B", partner: secondPartner,
    oldModel: "iPhone 13 128 GB", oldGrade: "2", sku: "MẪU-IP13", original: { base: 4_200_000, brand: 0, mwg: 100_000 } },
  { imei: "000000030000004", label: "Máy Android · đầu kỳ giá mới", date: "2026-11-01", program: "CT-A", partner: firstPartner,
    oldModel: "Galaxy A55 128 GB", oldGrade: "2", sku: "MẪU-A55", original: { base: 2_520_000, brand: 302_400, mwg: 150_000 } },
];
const galaxy = (gradeTwo: number) => ({
  platform: "ANDROID" as const,
  grades: {
    "1": { base: gradeTwo + 450_500, mwg: 190_000 },
    "2": { base: gradeTwo, mwg: 150_000 },
    "3": { base: gradeTwo - 450_500, mwg: 100_000 },
    "4": { base: 1_410_000, mwg: 70_000 }, "5": { base: 890_000, mwg: 0 }, "5+": { base: 420_500, mwg: 0 },
  },
});
const prices: PreviewPrice[] = [
  { from: "2026-10-01", to: "2026-10-31", partner: firstPartner, gradeCount: 6, models: { "Galaxy A55 128 GB": galaxy(2_410_500) } },
  { from: "2026-11-01", to: "2026-11-30", partner: firstPartner, gradeCount: 6, models: { "Galaxy A55 128 GB": galaxy(2_520_000) } },
  { from: "2026-11-01", to: "2026-11-30", partner: secondPartner, program: "CT-B", gradeCount: 5, models: {
    "iPhone 13 128 GB": { platform: "APPLE", grades: {
      "1": { base: 5_000_500, mwg: 150_000 }, "2": { base: 4_200_000, mwg: 100_000 }, "3": { base: 3_510_000, mwg: 50_000 },
      "4": { base: 2_480_000, mwg: 0 }, "5": { base: 1_220_000, mwg: 0 },
    } },
  } },
];
const rules: PreviewRule[] = [
  { from: "2026-10-01", to: "2026-10-31", partner: firstPartner, program: "CT-A", rule: { percent: 12, min: 300_000, max: 330_000 } },
  { from: "2026-11-01", to: "2026-11-30", partner: firstPartner, program: "CT-A", rule: { percent: 12, min: 300_000, max: 340_000 } },
  { from: "2026-11-01", to: "2026-11-30", partner: secondPartner, program: "CT-B", rule: { percent: 10, min: 100_000, max: 400_000, blockedPlatform: "APPLE" } },
];
const listPrices: PreviewListPrice[] = [
  { from: "2026-10-01", to: "2026-10-31", sku: "MẪU-A55", amount: 4_701_500 },
  { from: "2026-11-01", to: "2026-11-30", sku: "MẪU-A55", amount: 4_601_500 },
  { from: "2026-11-01", to: "2026-11-30", sku: "MẪU-IP13", amount: 6_800_200 },
];

const appliesOn = (date: string, range: EffectiveRange) => range.from <= date && date <= range.to;

const demo: PreviewDataset = { transactions, prices, rules, listPrices };
type TransactionIndex = Record<"old"|"new", Map<string, PreviewTransaction>>;
const emptyTransactionIndex:TransactionIndex={old:new Map(),new:new Map()};
let savedSnapshot: { path: string; modifiedAt: number; replaced: boolean; data: PreviewDataset; index: TransactionIndex } | undefined;

export function feeTransactionImeis(tx: PreviewTransaction) {
  // Older snapshots store valid aliases in new-then-old order and mark the new number separately.
  const newImei=tx.newImei??tx.primaryImei??"";
  const oldImei=tx.oldImei??(tx.identifiers?.find(key=>key!==newImei)??(newImei?"":tx.imei));
  return {oldImei:normalizeFeeIdentifier(oldImei),newImei:normalizeFeeIdentifier(newImei)};
}

function transactionIndex(rows: PreviewTransaction[]): TransactionIndex {
  const index: TransactionIndex = {old:new Map(),new:new Map()};
  for (const tx of rows) {
    const {oldImei,newImei}=feeTransactionImeis(tx);
    if(oldImei&&!index.old.has(oldImei))index.old.set(oldImei,tx);
    if(newImei&&!index.new.has(newImei))index.new.set(newImei,tx);
  }
  return index;
}
const demoIndex = transactionIndex(demo.transactions);

function copiedDataset() {
  const path = process.env.VTDD_TRADEIN_FEE_SNAPSHOT;
  if (!path) {
    if (tradeinFeeLive()) throw new Error("Chưa có nguồn dữ liệu tính lệch phí.");
    return null;
  }
  const modifiedAt = statSync(path).mtimeMs;
  const replaced=Boolean(feeSourcePolicy());
  if (savedSnapshot?.path === path && savedSnapshot.modifiedAt === modifiedAt && savedSnapshot.replaced===replaced) return savedSnapshot;
  const data = JSON.parse(readFileSync(path, "utf8")) as PreviewDataset;
  if (!Array.isArray(data.transactions) || !Array.isArray(data.prices) || !Array.isArray(data.rules) || !Array.isArray(data.listPrices)) {
    throw new Error("Bản sao dữ liệu chưa đúng định dạng.");
  }
  if(replaced)data.transactions=[];
  savedSnapshot = { path, modifiedAt, replaced, data, index: transactionIndex(data.transactions) };
  return savedSnapshot;
}

type FeeSourcePolicy = { sourceId:string; partners: [string,string][] };
export function feeSourcePolicy() {
  return process.env.VTDD_TRADEIN_FEE_DB ? record<FeeSourcePolicy>("tx-policy","current") : undefined;
}

function transactionSources() {
  const snapshot = copiedDataset();
  const uploaded=uploadedTransactionData().index;
  const dataset=snapshot?.data??demo;
  const replaced=Boolean(feeSourcePolicy());
  const indices=[uploaded,...(snapshot&&!replaced?[snapshot.index]:[])];
  return { dataset, indices, includeDemo:!replaced&&!snapshot?.data.full&&!tradeinFeeLive() };
}

const caseTransactionKey=(imei:string,identity:FeeTransactionIdentity)=>JSON.stringify([imei,identity.date,identity.partner,identity.oldModel]);

function findTransaction(imei: string, identity?: FeeTransactionIdentity, {dataset,indices,includeDemo}=transactionSources(), useRetained=true) {
  const lookupKey=normalizeFeeIdentifier(imei);
  const matches:{tx:PreviewTransaction;matchedBy:"old"|"new"}[]=[];
  for(const matchedBy of ["old","new"] as const){
    for(const index of indices){
      const tx=index[matchedBy].get(lookupKey);
      if(tx)matches.push({tx,matchedBy});
    }
  }
  // A saved case has a transaction identity of its own even when its IMEI was entered as the new-device number.
  const matchingCase=identity?.date?matches.filter(({tx})=>tx.date===identity.date&&tx.partner===identity.partner):[];
  const exactCase=matchingCase.find(({tx})=>tx.oldModel===identity?.oldModel);
  const correctedCase=identity?.date&&identity.partner&&identity.oldModel?matches.find(({tx})=>
    tx.sourceUtcDate===identity.date&&tx.partner===identity.partner&&tx.oldModel===identity.oldModel):undefined;
  const retained=!exactCase&&!correctedCase&&useRetained&&identity?.date&&process.env.VTDD_TRADEIN_FEE_DB?
    record<PreviewTransaction>("tx-case",caseTransactionKey(imei,identity)):undefined;
  if(retained)return {tx:retained,dataset,matchedBy:feeTransactionImeis(retained).oldImei===lookupKey?"old" as const:"new" as const,reference:undefined};
  const selection=exactCase??correctedCase??matchingCase[0]??matches[0];
  if(selection){
    const {tx,matchedBy}=selection;
    const {oldImei,newImei}=feeTransactionImeis(tx);
    const reference=tx.reference;
    // Older snapshots can attach the comparison using the opposite IMEI, before either side had its own field.
    const reused=indices.some(other=>{
      const newSide=other.new.get(oldImei);
      const oldSide=other.old.get(newImei);
      return (newSide&&feeTransactionImeis(newSide).oldImei!==oldImei)||
        (oldSide&&feeTransactionImeis(oldSide).newImei!==newImei);
    });
    const verified=reference?.date&&reference.partner!==undefined
      ? reference.date===tx.date&&reference.partner===tx.partner : !reused;
    return {tx,dataset,matchedBy,reference:verified?reference:undefined};
  }
  if (!includeDemo) return null;
  const tx=demoIndex.old.get(lookupKey);
  return tx?{tx,dataset:demo,matchedBy:"old" as const,reference:tx.reference}:null;
}

export function retainFeeCaseTransactions(db:DatabaseSync) {
  const sources=transactionSources();
  const cases=db.prepare("SELECT imei,partner,payload FROM fee_cases WHERE status!='deleted'").all();
  for(const row of cases){
    const {date,oldModel} = JSON.parse(String(row.payload)) as Pick<FeeTransactionIdentity,"date"|"oldModel">;
    if(!date||!oldModel)continue;
    const imei=String(row.imei),identity={date,oldModel,partner:String(row.partner)};
    const key=caseTransactionKey(imei,identity);
    if(record("tx-case",key,db))continue;
    const tx=findTransaction(imei,identity,sources,false)?.tx;
    if(tx?.date===date&&tx.partner===identity.partner&&tx.oldModel===oldModel)putRecord("tx-case",key,tx,db);
  }
}

export function feeCaseDeviceLookup() {
  let sources: ReturnType<typeof transactionSources> | null | undefined;
  return (imei:string,identity:FeeTransactionIdentity):(FeeCaseDevices & Pick<PreviewTransaction,"partner"|"oldModel"|"date"|"oldGrade"|"program">) | undefined=>{
    if(sources===undefined){
      try{sources=transactionSources();}
      catch{sources=null;}
    }
    if(!sources)return undefined;
    const match=findTransaction(imei,identity,sources);
    if(!match)return undefined;
    const {tx,matchedBy}=match;
    if ((identity.date && tx.date!==identity.date) || (identity.partner && tx.partner!==identity.partner) ||
        ((!identity.date || !identity.partner) && (matchedBy!=="old" || (identity.oldModel&&feePriceKey(identity.oldModel)!==feePriceKey(tx.oldModel)) || sources.indices.some(index=>{
          const other=index.old.get(normalizeFeeIdentifier(imei));
          return other&&(other.date!==tx.date||other.partner!==tx.partner||other.oldModel!==tx.oldModel);
        })))) return undefined;
    return {...feeTransactionDevices({...feeTransactionImeis(tx),newModel:tx.newModel}),oldModel:tx.oldModel,partner:tx.partner,
      date:tx.date,oldGrade:tx.oldGrade,program:tx.program};
  };
}

export function feeTransactionCreator(imei: string, identity?: FeeTransactionIdentity) {
  try { return findTransaction(imei,identity)?.tx.creator; }
  catch { return undefined; }
}

type UploadedData = { state:"draft"|"published"|"archived"|"withdrawn"; entries:PreviewTransaction[] };
let uploadedCache:{stamp:string;index:TransactionIndex;rows:PreviewTransaction[]} | undefined;
function uploadedTransactionData() {
  if(!process.env.VTDD_TRADEIN_FEE_DB) return {index:emptyTransactionIndex,rows:[]};
  const db=tradeinFeeDatabase();
  const revision=db.prepare("SELECT coalesce(max(updated),'') AS time, count(*) AS n FROM fee_records WHERE kind='tx-source'").get();
  const stamp=String(revision?.time)+"/"+String(revision?.n);
  if(uploadedCache?.stamp===stamp) return uploadedCache;
  const rows=records<UploadedData>("tx-source",db).filter(item=>["published","archived"].includes(item.value.state))
    .sort((a,b)=>Number(b.value.state==="published")-Number(a.value.state==="published")).flatMap(item=>item.value.entries);
  uploadedCache={stamp,rows,index:transactionIndex(rows)};
  return uploadedCache;
}
export function feeActiveTransactions() {
  return [...uploadedTransactionData().rows,...feeOriginalTransactions()].filter(row=>!row.historical);
}
export function feeOriginalTransactions() {
  if(feeSourcePolicy())return [];
  return (copiedDataset()?.data??demo).transactions.filter(row=>!row.historical);
}

function findPrice(tx: PreviewTransaction, dataset: PreviewDataset, gradeSix = false) {
  const {books,disabledSources}=activeFeePricing();
  const catalogs = [...books, ...dataset.prices.filter(book=>!disabledSources.has(feeSourcePriceKey("model",book)))];
  const code = feeProgramCode(tx.program);
  const applicable = catalogs.filter(price => (price.gradeCount===1)===gradeSix && !outsideFeePriceRetention(price.to)
    && appliesOn(tx.date, price) && (!price.partner || price.partner === tx.partner));
  return applicable.find(price => price.program && price.partner === tx.partner && feeProgramCode(price.program) === code)
    ?? applicable.find(price => price.program && !price.partner && feeProgramCode(price.program) === code)
    ?? applicable.find(price => !price.program && price.partner === tx.partner)
    ?? applicable.find(price => !price.program && !price.partner);
}

export function feeOriginalRuleKeys() {
  return new Set((copiedDataset()?.data ?? demo).rules.map(feeRuleKey));
}

export function feePriceSnapshotOverview() {
  const dataset = copiedDataset()?.data ?? demo;
  const active = activeFeePricing();
  const base = dataset.prices.map<FeePriceVersion>((price, index) => ({
    id: `model-source-${index}`, name: price.partner ? `Bảng theo loại · ${price.partner}` : "Bảng theo loại dùng chung",
    actor: "", at: "", state: active.disabledSources.has(feeSourcePriceKey("model",price))?"withdrawn":"source", rows: Object.keys(price.models).length, warnings: [], kind: "model", from: price.from, to: price.to,
    partner: price.partner ?? "", program: price.program ?? "", gradeCount: price.gradeCount,
  })).filter(price=>!outsideFeePriceRetention(price.to));
  const retail = new Map<string, FeePriceVersion>();
  for (const price of dataset.listPrices) {
    if(outsideFeePriceRetention(price.to))continue;
    const key = price.from + "/" + price.to;
    const entry = retail.get(key);
    if (entry) entry.rows++;
    else retail.set(key, { id: "list-source-"+key, name: "Giá niêm yết", actor: "", at: "", state: active.disabledSources.has(feeSourcePriceKey("list",price))?"withdrawn":"source",
      rows: 1, warnings: [], kind: "list", from: price.from, to: price.to, partner: "", program: "", gradeCount: 0 });
  }
  const rules = new Map(dataset.rules.filter(item=>!outsideFeePriceRetention(item.to)).map(item => [feeRuleKey(item), { id: feeRuleKey(item), value: item, local: false,
    disabled:active.disabledRules.has(feeRuleKey(item)) }]));
  for (const item of active.rules) if(!outsideFeePriceRetention(item.value.to)){
    rules.set(item.id, { ...item, local: true,disabled:active.disabledRules.has(item.id) });
  }
  const partners = new Map<string, string>(feeSourcePolicy()?.partners);
  for (const tx of [...uploadedTransactionData().rows,...dataset.transactions]) {
    if(!tx.partner)continue;
    const name=tx.partnerName?.trim();
    const previous=partners.get(tx.partner);
    if(!previous||(previous===tx.partner&&name)) partners.set(tx.partner,name||tx.partner);
  }
  const models = [...new Set([...dataset.prices.filter(price=>!outsideFeePriceRetention(price.to)&&!active.disabledSources.has(feeSourcePriceKey("model",price))),
    ...active.books.filter(price=>!outsideFeePriceRetention(price.to))].flatMap(price => Object.keys(price.models)))].sort((a,b)=>a.localeCompare(b,"vi"));
  return { base: [...base, ...retail.values()], rules: [...rules.values()], mappings: active.mappings, partners: [...partners], models };
}

export function getFeeSnapshotPrice(id: string): FeePriceDetail | null {
  const dataset = copiedDataset()?.data ?? demo;
  const version = feePriceSnapshotOverview().base.find(item => item.id === id);
  if (!version) return null;
  const sheet = dataset.prices[Number(id.replace("model-source-",""))];
  const preview = version.kind === "model" && sheet
    ? Object.entries(sheet.models).slice(0,12).map(([key, item]) => ({ key, name: key, amount: 0,
      prices: gradeKeys(sheet.gradeCount).map(grade => item.grades[grade]?.base ?? null),
      mwg: gradeKeys(sheet.gradeCount).map(grade => item.grades[grade]?.mwg ?? 0) }))
    : dataset.listPrices.filter(item => item.from === version.from && item.to === version.to).slice(0,12)
      .map(item => ({ key: item.sku, name: "", amount: item.amount }));
  return { ...version, preview, history: process.env.VTDD_TRADEIN_FEE_DB?feePriceHistory(id):[] };
}

export const tradeinFeePreviewEnabled = () => tradeinFeeLive() || process.env.VTDD_TRADEIN_FEE_PREVIEW === "1";
export const tradeinFeePreviewSamples = transactions.map(({ imei, label }) => ({ imei, label, source: "demo" as const }));
export function listTradeinFeePreviewSamples() {
  const snapshot = copiedDataset()?.data;
  if (snapshot?.full) return [];
  return [
    ...(snapshot?.transactions ?? []).map(({ imei, label }) => ({ imei, label, source: "copy" as const })),
    ...tradeinFeePreviewSamples,
  ];
}

const normalized = (value: string) => value.trim().normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();

function supportRule(tx: Pick<PreviewTransaction,"date"|"program"|"partner">, dataset: PreviewDataset) {
  const active = activeFeePricing();
  if (!dataset.full && !active.rules.length&&!active.disabledRules.size) return dataset.rules.find(entry =>
    entry.program === tx.program && entry.partner === tx.partner && appliesOn(tx.date, entry) && !outsideFeePriceRetention(entry.to));
  const options = [...dataset.rules, ...active.rules.map(item => item.value)].filter(item=>!active.disabledRules.has(feeRuleKey(item)));
  const full = normalized(tx.program);
  const code = feeProgramCode(full);
  let best: PreviewRule | undefined;
  let bestScore = -1;
  for (let i = options.length - 1; i >= 0; i--) {
    const entry = options[i];
    if (!appliesOn(tx.date, entry) || (entry.partner && entry.partner !== tx.partner)) continue;
    const key = normalized(entry.program);
    const rank = key === code ? 30 : key === full ? 25 : key && !/^\d+$/.test(key) && full.includes(key) ? 10 : 0;
    if (!rank) continue;
    const score = rank + (entry.partner ? 20 : 0);
    if (score > bestScore && !outsideFeePriceRetention(entry.to)) { best = entry; bestScore = score; }
  }
  return best;
}

export function hasTradeinFeeRule(date:string,program:string,partner:string) {
  return Boolean(supportRule({date,program,partner},copiedDataset()?.data??demo));
}

function listPrice(tx: PreviewTransaction, dataset: PreviewDataset) {
  const raw = tx.sku.replace(/\.0+$/, "");
  const digits = raw.replace(/\D/g, "");
  const trimmed = digits.replace(/^0+/, "");
  const aliases = dataset.full ? [raw, digits, digits.startsWith("1") ? "0" + digits : "", trimmed, trimmed.startsWith("1") ? "0" + trimmed : ""] : [raw];
  const {retail,disabledSources}=activeFeePricing();
  const local = retail.find(book => !outsideFeePriceRetention(book.to)&&appliesOn(tx.date, book));
  for (const code of new Set(aliases.filter(Boolean))) {
    const entry = local ? local.items.get(code) : dataset.listPrices.find(price => price.sku === code && !outsideFeePriceRetention(price.to)
      && !disabledSources.has(feeSourcePriceKey("list",price))&&appliesOn(tx.date, price));
    if (entry && entry.amount > 0) return entry;
  }
  return undefined;
}

export function feeApplicablePriceVersion(imei:string,identity:FeeTransactionIdentity,grade?:string) {
  const match=findTransaction(imei,identity);
  if(!match)return undefined;
  const price=findPrice(match.tx,match.dataset,grade==="6");
  return price && (price.versionId??null);
}

export function lookupTradeinFeePreview(imei: string, identity?: FeeTransactionIdentity) {
  const match = findTransaction(imei,identity);
  if (!match) return null;
  const { tx, dataset, matchedBy, reference } = match;
  const { reference:storedReference, identifiers, primaryImei, ...publicTransaction } = tx;
  void storedReference; void identifiers; void primaryImei;
  const regular = findPrice(tx, dataset), gradeSix = findPrice(tx, dataset, true);
  const price = regular ?? gradeSix;
  if (!price && !dataset.full) throw new Error("Chưa có bảng giá đúng ngày xuất của giao dịch.");
  const models = new Map<string,{name:string; grades:Set<TradeinGrade>}>();
  for (const catalog of [regular,gradeSix]) {
    if(!catalog)continue;
    for(const [name,entry] of Object.entries(catalog.models)){
      const key=feePriceKey(name);
      const model=models.get(key)??{name,grades:new Set<TradeinGrade>()};
      for(const grade of gradeKeys(catalog.gradeCount))if(entry.grades[grade]!==undefined)model.grades.add(grade);
      models.set(key,model);
    }
  }
  const availableModels=[...models.values()].map(({name,grades})=>({name,grades:TRADEIN_GRADES.filter(grade=>grades.has(grade))}));
  const exact = availableModels.find(item => normalized(item.name) === normalized(tx.oldModel))?.name;
  const mapped = matchFeeModel(activeFeePricing().mappings, tx.oldModel, tx.partner, tx.program, tx.sku);
  const edited = mapped ? models.get(feePriceKey(mapped))?.name : undefined;
  return {
    ...publicTransaction, ...feeTransactionImeis(tx), imei, matchedBy,
    source: dataset === demo ? "demo" as const : "copy" as const,
    mappedModel: edited ?? reference?.model ?? tx.mappedModel ?? exact ?? tx.oldModel,
    mappingSource: edited ? "mapping" as const : reference ? "record" as const : "catalog" as const,
    suggestedGrade: reference?.grade ?? tx.oldGrade,
    hasListPrice: Boolean(listPrice(tx, dataset)),
    availableModels,
    pricePeriod: { from: price?.from ?? "", to: price?.to ?? "", gradeCount: price?.gradeCount ?? 5 },
    ...(gradeSix?{gradeSixPeriod:{from:gradeSix.from,to:gradeSix.to}}:{}),
  };
}
export type TradeinFeePreviewTransaction = NonNullable<ReturnType<typeof lookupTradeinFeePreview>> & { pending?:boolean };
export type TradeinFeePreviewResult = TradeinFeeResult & { comparison?: { matched: boolean; recordedAmount: number } };

export function feeSpecialGradeIssue(tx: TradeinFeePreviewTransaction | null, model: string, grade: string) {
  if(grade!=="6"&&grade!=="5+")return "";
  const selected = tx?.availableModels.find(option=>feePriceKey(option.name)===feePriceKey(model));
  const present = selected ? selected.grades.includes(grade) : tx?.availableModels.some(option=>option.grades.includes(grade));
  return present?"":`Bảng giá áp dụng theo ngày xuất và đối tác chưa có giá Loại ${grade}${selected?" cho model đã chọn":""}.`;
}

export function runTradeinFeePreview(imei: string, mode: TradeinFeeMode, model: string, grade: string, identity?: FeeTransactionIdentity): TradeinFeePreviewResult {
  const match = findTransaction(imei,identity);
  if (!match) throw new Error("Chưa tìm thấy IMEI trong kho giao dịch.");
  const { tx, dataset, reference } = match;
  if (mode !== "difference") {
    if (mode === "risk" && tx.riskTransferAllowed === false) {
      throw new Error("Hồ sơ của đối tác này không áp dụng hình thức chuyển rủi ro.");
    }
    const list = listPrice(tx, dataset);
    return calculateTradeinSettlement(mode, tx.original, list?.amount);
  }
  const catalog = findPrice(tx, dataset,grade==="6");
  if (!catalog) throw new Error(grade==="6"?"Chưa có bảng giá Loại 6 đúng ngày xuất của giao dịch.":"Chưa có bảng giá đúng ngày xuất của giao dịch.");
  const selectedModel = Object.entries(catalog.models).find(([name]) => feePriceKey(name) === feePriceKey(model))?.[1];
  if (!selectedModel) throw new Error("Xin chọn tên máy trong bảng giá áp dụng.");
  if (catalog.gradeCount === 5 && grade === "5+") throw new Error("Bảng giá này có 5 loại. Xin chọn từ Loại 1 tới Loại 5.");
  const actualGrade = gradeKeys(catalog.gradeCount).find(value => value === grade);
  const gradePrice = actualGrade && selectedModel.grades[actualGrade];
  if (!gradePrice) throw new Error("Chưa có giá cho loại máy đã chọn.");
  const support = supportRule(tx, dataset);
  if (!support) throw new Error("Chưa có quy tắc trợ giá đúng ngày xuất.");
  const platform = feeAppleModel.test(tx.oldModel) ? "APPLE" : selectedModel.platform;
  const result = calculateTradeinDifference(tx.original, gradePrice, support.rule, platform);
  if (result.mode !== "difference" || !reference || reference.model !== model || reference.grade !== grade) return result;
  const matched = result.amount === reference.amount && result.direction === reference.direction
    && result.actual.base === reference.actual.base && result.actual.brand === reference.actual.brand && result.actual.mwg === reference.actual.mwg;
  return { ...result, comparison: { matched, recordedAmount: reference.amount } };
}
