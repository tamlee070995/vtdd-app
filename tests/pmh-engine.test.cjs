const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const moduleBox={exports:{}};new Function('require','module','exports',ts.transpileModule(fs.readFileSync('lib/pmh-engine.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText)(n=>n==='server-only'?{}:n==='@/lib/pmh-engine/rules.cjs'?require('../lib/pmh-engine/rules.cjs'):require(n),moduleBox,moduleBox.exports);
const {nativePmhEngine,verifyPmhEligibility}=moduleBox.exports;
const master={fetchedAt:Date.now(),tables:{model_cu:[['tensanphamthuvao','bonho','Loại 1','Loại 2','Loại 3','Loại 4','Loại 5'],['Apple iPhone 13','128GB',5000000,4500000,4000000,2000000,1000000]],model_moi:[['tensanphamdoilen','hang'],['Apple iPhone 15 128GB','Apple']],Data_RSM:[['Mã ST','Tên ST','Event'],['001','Shop','']],Data_NV:[['Mã NV','Tên NV','Mã ST'],['123','NV','001']]}};
test('native model rules retain source capacity/alias checks',()=>{const engine=nativePmhEngine(master,{});const entries=[engine.buildTradeInModelEntry_('Apple iPhone 13','128GB',2,'model_cu','')];assert.equal(engine.verifyModelInCurrentTradeInList_('iPhone 13 128GB',entries).inList,true);assert.equal(engine.verifyModelInCurrentTradeInList_('iPhone 13 256GB',entries).inList,false);assert.equal(verifyPmhEligibility(engine,{flow:'NgoaiDS',body:{modelCu:'iPhone 13 128GB'}},master).allowed,false);assert.equal(verifyPmhEligibility(engine,{flow:'NgoaiDS',body:{modelCu:'Nokia C31 128GB'}},master).allowed,true);});
test('route switches stay independent, configuration secrets are never mutated',()=>{const original={AI_NGOAIDS_ENABLED:'true',AI_CHIENGIA_ECOSWAP_ENABLED:'false',AI_CHIENGIA_OTHER_ENABLED:'false',GEMINI_API_KEY:'TEST_ONLY'},before=JSON.stringify(original),engine=nativePmhEngine(master,original),config=engine.getAiConfig();assert.equal(engine.isAiEnabledForRequest_(config,'NgoaiDS',''),true);assert.equal(engine.isAiEnabledForRequest_(config,'ChienGia','ECOSWAP'),false);assert.equal(engine.isAiEnabledForRequest_(config,'ChienGia','CPS'),false);assert.equal(JSON.stringify(original),before);assert.equal(engine.parsePmhAmountFromMenhGia_('500K MNDS'),500000);});
test('ECOSWAP cannot approve using the other route schema',()=>{const engine=nativePmhEngine(master,{}),row=Array(26).fill('');row[21]='ECOSWAP';const result=engine.validateChienGiaAiPricingBeforePin_({status:'Approved',_promptRoute:'ChienGiaOther',_schemaProfile:'ChienGiaOther'},row,'ChienGia');assert.equal(result.ok,false);});
test('ECOSWAP compares the declared grade to the POS and uses only the evidence amounts',()=>{
  const engine=nativePmhEngine(master,{},[['available-pin','','300K CGIA']]), row=Array(26).fill('');
  row[1]='001';row[2]='123';row[16]='Apple iPhone 13 128GB';row[17]='Apple iPhone 15 128GB';row[21]='ECOSWAP';row[22]='Loại 5+';row[23]=2700000;
  const ai={status:'Approved',_promptRoute:'ChienGiaEcoswap',_schemaProfile:'ChienGiaEcoswap',modelCuImage3:row[16],modelMoiImage3:row[17],
    tradeInTypeImage4:'Loại 5+',ecoswapAmount:2300000,ecoswapTotalAmount:2700000,mwgPosAmount:2000000,priceDifference:300000};
  assert.equal(engine.validateChienGiaAiPricingBeforePin_(ai,row,'ChienGia').selectedMenhGia,'300K CGIA');
  assert.equal(engine.validateChienGiaAiPricingBeforePin_({...ai,tradeInTypeImage4:'Loại 5'},row,'ChienGia').ok,false);
  assert.equal(engine.validateChienGiaAiPricingBeforePin_({...ai,ecoswapTotalAmount:2500000},row,'ChienGia').decisionStatus,'Rejected_Hard');
  assert.doesNotMatch(engine.getAiConfig().promptChienGiaEcoswap,/sẽ lấy giá chuẩn từ sheet model_cu/);
});
test('missing Gemini credentials returns a pending decision without making a network request',async()=>{const engine=nativePmhEngine(master,{});const before=global.fetch;global.fetch=()=>{throw Error('No network expected');};try{const result=await engine.evaluateWithGemini('490154203237518','Nokia C31 128GB',[],'NgoaiDS',{});assert.equal(result.status,'Pending');}finally{global.fetch=before;}});
test('AI approval requires matching evidence of both IMEIs and the new model',()=>{
  const engine=nativePmhEngine(master,{}),oldImei='490154203237518',newImei='356938035643809',model='Apple iPhone 15 128GB';
  const result={visibleIds:[oldImei],newVisibleIds:[newImei],newMatchedValue:newImei,newExactMatch:true,modelMoiImeiImage:'iPhone 15 128GB'};
  assert.equal(engine.validateAiApprovalBeforePin_(result,oldImei).ok,true);
  assert.equal(engine.validateAiApprovalBeforePin_({...result,visibleIds:[]},oldImei).status,'Pending');
  assert.equal(engine.validateAiApprovalBeforePin_({...result,visibleIds:[newImei]},oldImei).status,'Rejected_Hard');
  assert.equal(engine.validateNewImeiApprovalBeforePin_(result,newImei,model).ok,true);
  assert.equal(engine.validateNewImeiApprovalBeforePin_({...result,modelMoiImeiImage:''},newImei,model).status,'Rejected_Soft');
  assert.equal(engine.validateNewImeiApprovalBeforePin_({...result,newVisibleIds:[oldImei]},newImei,model).status,'Rejected_Hard');
  assert.equal(engine.validateNewImeiApprovalBeforePin_({...result,modelMoiImeiImage:'iPhone 15 256GB'},newImei,model).status,'Rejected_Hard');
});
test('the new-model guard treats 5G as network and Capacity as storage without accepting a different model',()=>{
  const engine=nativePmhEngine(master,{}),newImei='356938035643809';
  const check=(declared,observed)=>engine.validateNewImeiApprovalBeforePin_({modelMoiImeiImage:observed,newVisibleIds:[newImei],newMatchedValue:newImei,newExactMatch:true},newImei,declared).ok;
  assert.equal(check('XIAOMI 17 ULTRA 5G (16+512G)','Xiaomi 17 Ultra 5G 16GB RAM 512GB ROM'),true);
  assert.equal(check('XIAOMI 17 ULTRA 5G (16+512G)','Xiaomi 17 Ultra 4G 16GB RAM 512GB ROM'),false);
  assert.equal(check('XIAOMI 17 ULTRA 5G (16+512G)','Xiaomi 17 Ultra 5G 12GB RAM 512GB ROM'),false);
  assert.equal(check('iPhone 16 Pro Max 256GB','Model Name: iPhone 16 Pro Max Capacity 256GB'),true);
  assert.equal(check('iPhone 16 Pro Max 256GB','Model Name: iPhone 16 Pro Max Capacity 512GB'),false);
  assert.equal(check('iPhone 16 Pro Max 256GB','Model Name: iPhone 16 Pro Capacity 256GB'),false);
});
