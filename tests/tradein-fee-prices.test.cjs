const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Workbook } = require("exceljs");
const load = require("../scripts/pmh-runtime-loader.cjs");
process.env.VTDD_TRADEIN_FEE_DB = ":memory:";
delete process.env.VTDD_TRADEIN_FEE_SNAPSHOT;
const { feePriceHeaders } = load("lib/tradein-fee-price-types.ts");
const { amount, readFeePriceFile } = load("lib/tradein-fee-price-file.ts");
const { changeFeePriceVersion, feeUploadScope, getFeePriceVersion, listFeePriceVersions, saveFeePriceDraft, saveFeeRule, saveFeeMapping } =
  load("lib/tradein-fee-price-store.ts");
const { feePriceSnapshotOverview, lookupTradeinFeePreview, runTradeinFeePreview } = load("lib/tradein-fee-preview.ts");

const actor = { id: "nh", name:"Ngành hàng", role:"category" };
const pbh = { id:"pbh", name:"Phòng bảo hành", role:"pbh" };
const scope = { kind:"model", partner:"Đối tác 01", program:"", from:"2026-10-01", to:"2026-10-31", gradeCount:6 };
const headers = feePriceHeaders("model",6).join(",");
const model = "Galaxy A55 128 GB";
const imei = "000000010000008";
const uploaded = (filename, content) => new File([content], filename);

test("keeps grouping marks distinct from a fractional dong in CSV and XLSX", async () => {
  const name = "OPPO A5 PRO 5G";
  const row = [name, "3,170,000", 2_690_000, 2_210_000, 1_660_000, "260,000", "480.000", 0, 0, 0, 0, 0, 0];
  const csv = [feePriceHeaders("model", 6), row].map(values => values.map(value => '"' + value + '"').join(",")).join("\n");
  const book = new Workbook();
  const sheet = book.addWorksheet("Bảng giá");
  sheet.addRow(feePriceHeaders("model", 6));
  sheet.addRow(row);
  for (const file of [uploaded("gia.csv", csv), uploaded("gia.xlsx", await book.xlsx.writeBuffer())]) {
    const result = await readFeePriceFile(file, scope);
    assert.deepEqual(result.cells[0].prices, [3170000,2690000,2210000,1660000,260000,480000]);
  }
  assert.equal(amount("3544363.636", 2, "Giá máy mới"), 3_544_364);
  assert.equal(amount("3.544.363,636", 2, "Giá máy mới"), 3_544_364);
  assert.equal(amount(260, 2, "Giá máy mới"), 260);
});

test("only category can activate a price; an overlapping period is blocked and rollback restores the original", async () => {
  const original = runTradeinFeePreview(imei,"difference",model,"3").amount;
  const request = { from:scope.from, to:scope.to };
  const csv = `\uFEFF${headers}\n${model},3300000,3100000,"1.500.000",1400000,1000000,500000,0,0,0,0,0,0\n`;
  const parsed = await readFeePriceFile(uploaded("Bang gia.csv",csv),scope);
  assert.equal(parsed.cells[0].prices[2],1_500_000);
  assert.throws(()=>saveFeePriceDraft(pbh,scope,"wrong.csv",parsed),{status:403});
  assert.throws(()=>listFeePriceVersions(pbh),{status:403});
  const draft = saveFeePriceDraft(actor,scope,"Bang gia.csv",parsed);
  assert.equal(saveFeePriceDraft(actor,scope,"Bang gia.csv",parsed).id,draft.id);
  assert.equal(runTradeinFeePreview(imei,"difference",model,"3").amount,original);
  const base = feePriceSnapshotOverview().base;
  assert.throws(()=>changeFeePriceVersion(actor,draft.id,"apply",base,request),{status:409});
  assert.equal(changeFeePriceVersion(actor,draft.id,"apply",base,{...request,replace:true}).state,"published");
  const changed = runTradeinFeePreview(imei,"difference",model,"3").amount;
  assert.notEqual(changed,original);
  const partial = saveFeePriceDraft(actor,{...scope,from:"2026-10-02"},"Overlap.csv",parsed);
  assert.throws(()=>changeFeePriceVersion(actor,partial.id,"apply",base,{from:"2026-10-02",to:scope.to,replace:true}),{status:409});
  const second = saveFeePriceDraft(actor,scope,"next.csv",{...parsed,cells:parsed.cells.map(row=>({...row,prices:row.prices.map(x=>x+10000)}))});
  changeFeePriceVersion(actor,second.id,"apply",base,{...request,replace:true});
  assert.equal(getFeePriceVersion(actor,draft.id).state,"superseded");
  changeFeePriceVersion(actor,second.id,"withdraw",base,{});
  assert.equal(getFeePriceVersion(actor,draft.id).state,"published");
  assert.equal(runTradeinFeePreview(imei,"difference",model,"3").amount,changed);
  changeFeePriceVersion(actor,draft.id,"withdraw",base,{});
  assert.equal(runTradeinFeePreview(imei,"difference",model,"3").amount,original);
  assert.ok(getFeePriceVersion(actor,draft.id).history.length>=4);
});

test("XLSX keeps codes as entered and warns about repeated retail codes", async () => {
  const book = new Workbook();
  const sheet = book.addWorksheet("Giá niêm yết");
  sheet.addRow(feePriceHeaders("list",0));
  sheet.addRow(["00017","Máy thử","1,234,567.50"]);
  sheet.addRow(["00017","Dòng trùng",2000000]);
  sheet.addRow(["00019","Chưa có giá","-"]);
  const result = await readFeePriceFile(uploaded("list.xlsx",await book.xlsx.writeBuffer()),{...scope,kind:"list",gradeCount:0});
  assert.deepEqual(result.cells.map(row=>[row.key,row.amount]),[["00017",1234568],["00019",0]]);
  assert.equal(result.warnings.length,2);
  await assert.rejects(readFeePriceFile(uploaded("missing.csv","Tên máy,Giá\nMáy,abc"),scope),/Thiếu cột/);
});

test("legacy price reads still work and unrelated accounts cannot save a rule or a mapping", () => {
  assert.ok(lookupTradeinFeePreview(imei).availableModels.length);
  assert.throws(()=>saveFeeRule(pbh,{}),{status:403});
  assert.throws(()=>saveFeeMapping(pbh,{}),{status:403});
  assert.throws(()=>saveFeeRule(actor,{program:"16",partner:"56542",from:"2026-10-01",to:"2026-10-30",percent:30,min:100,max:50,
    blockedPlatform:""}), /mức trợ giá/);
});

test("Loại 6 supplements the regular price and both special grades follow partner and issue date", async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"fee-grade-six-"));
  const snapshot=path.join(dir,"source.json");
  process.env.VTDD_TRADEIN_FEE_SNAPSHOT=snapshot;
  t.after(()=>{delete process.env.VTDD_TRADEIN_FEE_SNAPSHOT;fs.rmSync(dir,{recursive:true,force:true});});
  const dates={from:"2099-07-01",to:"2099-07-31"};
  const season={from:"2099-07-01",to:"2099-08-31"};
  const name="Máy thử Loại 6";
  const transactions=["25264","56542","25264"].map((partner,index)=>({imei:String(index+99).padStart(15,"0"),
    date:index===2?"2099-08-15":"2099-07-15",partner,program:"123",sku:"001",oldModel:name,oldGrade:"2",
    original:{base:1000000,brand:0,mwg:0}}));
  const price=(partner,gradeCount,grades)=>({...season,partner,gradeCount,models:{[name]:{platform:"ANDROID",grades}}});
  const prices=[price("25264",5,{"3":{base:800000,mwg:0}}),price("56542",6,{"5+":{base:600000,mwg:0}})];
  fs.writeFileSync(snapshot,JSON.stringify({full:true,transactions,prices,listPrices:[],
    rules:[{...season,program:"123",partner:"",rule:{percent:0,min:0,max:0}}]}));
  const [dmx,eco,outside]=transactions;
  const admin={id:"admin",name:"Quản trị",role:"admin"};
  const form=new FormData();
  for(const [key,value] of Object.entries({kind:"model",gradeCount:"1",...dates}))form.set(key,value);
  const gradeSix=feeUploadScope(form);
  assert.equal(gradeSix.partner,"25264");
  form.set("partner","56542");
  assert.equal(feeUploadScope(form).partner,"56542");
  assert.deepEqual(feePriceHeaders("model",1),["TÊN MODEL HÃNG","LOẠI 6","LOẠI 6-MWG"]);
  const workbook=new Workbook(), sheet=workbook.addWorksheet("BANG_GIA_THEO_LOAI");
  sheet.addRow(["TÊN MODEL HÃNG","LOẠI 6","LOẠI 6-MWG"]);
  sheet.addRow([name.toUpperCase(),400000,100000]);
  const parsed=await readFeePriceFile(uploaded("Loại 6.xlsx",await workbook.xlsx.writeBuffer()),gradeSix);
  const draft=saveFeePriceDraft(admin,gradeSix,"Loại 6.xlsx",parsed);
  assert.deepEqual(lookupTradeinFeePreview(dmx.imei).availableModels[0].grades,["3"]);
  changeFeePriceVersion(admin,draft.id,"apply",feePriceSnapshotOverview().base,dates);
  assert.deepEqual(lookupTradeinFeePreview(dmx.imei).availableModels,[{name,grades:["3","6"]}]);
  assert.deepEqual(lookupTradeinFeePreview(eco.imei).availableModels[0].grades,["5+"]);
  assert.deepEqual(lookupTradeinFeePreview(outside.imei).availableModels[0].grades,["3"]);
  const normal=runTradeinFeePreview(dmx.imei,"difference",name,"3");
  const manual=runTradeinFeePreview(dmx.imei,"difference",name,"6");
  assert.equal(normal.actual.base,800000);
  assert.deepEqual([manual.actual.base,manual.actual.mwg],[400000,100000]);

  const {previewBulkCases,applyBulkCases}=load("lib/tradein-fee-operations.ts");
  const {saveTradeinFeeCase}=load("lib/tradein-fee-cases.ts");
  const {feeApplicablePriceVersion}=load("lib/tradein-fee-preview.ts");
  assert.equal(feeApplicablePriceVersion(dmx.imei,dmx,"6"),draft.id);
  assert.equal(feeApplicablePriceVersion(dmx.imei,dmx,"3"),null);
  const check=async (item,grade)=> (await previewBulkCases(admin,uploaded("bulk.csv",
    `IMEI,LOAI_THUC_TE,MODEL_BANG_GIA\n${item.imei},Loại ${grade},${name}\n`)))[0];
  assert.match((await check(eco,"6")).error,/chưa có giá Loại 6/);
  assert.match((await check(outside,"6")).error,/chưa có giá Loại 6/);
  assert.match((await check(dmx,"5+")).error,/chưa có giá Loại 5\+/);
  const valid=await check(dmx,"6"),validEco=await check(eco,"5+");
  assert.ok(valid.input&&validEco.input);
  const invalid={...valid.input,imei:outside.imei};
  assert.throws(()=>saveTradeinFeeCase(admin,randomUUID(),invalid,[],[]),{status:422});
  const single=saveTradeinFeeCase(admin,randomUUID(),valid.input,[],[]);
  assert.equal(single.calculation.actual.base,400000);
  assert.deepEqual(single.pricePeriod,dates);
  const [bulk]=await applyBulkCases(admin,{operation:randomUUID(),rows:[validEco.input]});
  assert.ok(bulk.id);

  const replacement=saveFeePriceDraft(admin,gradeSix,"Loại 6 mới.xlsx",{...parsed,cells:parsed.cells.map(cell=>({...cell,prices:[500000]}))});
  changeFeePriceVersion(admin,replacement.id,"apply",feePriceSnapshotOverview().base,{...dates,replace:true});
  assert.equal(runTradeinFeePreview(dmx.imei,"difference",name,"6").actual.base,500000);
  changeFeePriceVersion(admin,replacement.id,"withdraw",[],{});
  assert.equal(runTradeinFeePreview(dmx.imei,"difference",name,"6").actual.base,400000);
  changeFeePriceVersion(admin,draft.id,"withdraw",[],{});
  assert.deepEqual(lookupTradeinFeePreview(dmx.imei).availableModels[0].grades,["3"]);
});
