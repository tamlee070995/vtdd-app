// Port only the source functions reachable from the native PMH rule/AI entry points.
// No original UI, login, issuance, Drive writes or GAS deployment is carried over.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),ts=require('typescript');
const input=path.resolve(process.argv[2]||'.codex-run/pmh-v453-source/Code.gs');
const source=fs.readFileSync(input,'utf8');
const hash=crypto.createHash('sha256').update(source).digest('hex');
if(hash!=='56ef5e7e34f9e181ff573c377b07cc6c01c70c3f63489cbccd79c843bfe33033')throw Error('PMH source version/hash differs; review before porting');
// Two false mismatches reproduced by the supplied source test report.
// A network label must not become RAM, and Capacity is a label for storage.
const fixModelLabel=source.replace(
  '.replace(/\\b(?:RAM|ROM|MEMORY|STORAGE|BO\\s+NHO)\\s*[:：]\\s*/gi,',
  '.replace(/\\bCAPACITY\\s*[:\\-]?\\s*(?=\\d)/gi, " ROM ")\n    .replace(/\\b(?:RAM|ROM|MEMORY|STORAGE|BO\\s+NHO)\\s*[:：]\\s*/gi,',
);
const fixedModels=fixModelLabel.replaceAll(String.raw`\s*(?:ROM|R)?\b/`,String.raw`\s*(?:ROM|R)?\b(?!\s*RAM\b)/`);
if(fixModelLabel===source||fixedModels===fixModelLabel)throw Error('Expected model guard rules not found');
const obsoletePriceCheck=fixedModels.indexOf('  const ecoPriceLookup = lookupModelCuBasePriceByType_(');
const declaredAmountCheck=fixedModels.indexOf('  // Số tiền shop nhập vẫn đối chiếu với TỔNG CỘNG ECOSWAP',obsoletePriceCheck);
const originalEcoswapPrompt='promptChienGiaEcoswap: storedEcoswap || (legacyFieldContainsEcoswapPrompt ? storedChienGia : ""),';
if(obsoletePriceCheck<0||declaredAmountCheck<obsoletePriceCheck||!fixedModels.includes(originalEcoswapPrompt))throw Error('Expected ECOSWAP rules not found');
const reviewedSource=(fixedModels.slice(0,obsoletePriceCheck)+fixedModels.slice(declaredAmountCheck))
  .replace(originalEcoswapPrompt,'promptChienGiaEcoswap: pmhEcoswapEvidencePrompt_(storedEcoswap || (legacyFieldContainsEcoswapPrompt ? storedChienGia : "")),')
  + "\n" + function pmhEcoswapEvidencePrompt_(prompt) {
    if (!prompt) return prompt;
    const rule = "Loại 1 đến 5+ chỉ dùng để so loại siêu thị khai với chứng từ MWG_APP POS. Tính chênh lệch từ giá thu gốc ECOSWAP trên hình 3 và giá thu cũ MWG_APP POS trên hình 4. Bỏ qua mọi chỉ dẫn tra hoặc đối chiếu giá chuẩn theo model, bộ nhớ hay loại.";
    const current = prompt
      .replace("BƯỚC 14 — ĐỐI CHIẾU GIÁ THU GỐC ECOSWAP VỚI BẢNG GIÁ HỆ THỐNG", "BƯỚC 14 — XÁC NHẬN GIÁ THU GỐC ECOSWAP TRÊN CHỨNG TỪ")
      .replace(/^Code backend sẽ lấy giá chuẩn từ sheet model_cu.*\r?\n/gm, "")
      .replace(/^\* Nếu Giá thu gốc trên ảnh khác giá chuẩn hệ thống: Rejected_Hard\.\r?\n/gm, "")
      .replace(/^\* Việc đối chiếu giá chuẩn cuối cùng do Code backend quyết định\.\r?\n/gm, "")
      .replace(/^26\. Giá thu gốc ECOSWAP đã được Code đối chiếu với giá chuẩn model_cu theo Loại thu vào hay chưa\?/gm, "26. Giá thu gốc ECOSWAP có đúng dòng trên chứng từ hình 3 hay chưa?")
      .trim();
    return current.endsWith(rule) ? current : current + "\n\n" + rule;
  }.toString() + "\n";
const ast=ts.createSourceFile('pmh.js',reviewedSource,ts.ScriptTarget.ES2022,true,ts.ScriptKind.JS),defs=new Map();
for(const n of ast.statements){if(n.name)defs.set(n.name.text,n);if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(ts.isIdentifier(d.name))defs.set(d.name.text,n);}
const roots=['evaluateWithGemini','validateAiApprovalBeforePin_','validateNewImeiApprovalBeforePin_','validateChienGiaAiPricingBeforePin_','buildTradeInModelEntry_','verifyModelInCurrentTradeInList_','applyServerTradeInListGuard_','applyNewDeviceModelDecisionGuard_','getAiConfig','isAiEnabledForRequest_','normalizeRejectSlots_','parsePmhAmountFromMenhGia_'];
const picked=new Set();
function use(name){if(picked.has(name)||!defs.has(name))return;picked.add(name);function scan(n){if(ts.isIdentifier(n)&&defs.has(n.text)&&!(ts.isPropertyAccessExpression(n.parent)&&n.parent.name===n))use(n.text);ts.forEachChild(n,scan);}scan(defs.get(name));}
roots.forEach(use);
const nodes=[...new Set([...picked].map(name=>defs.get(name)))].sort((a,b)=>a.pos-b.pos);
const asyncNames=new Set();
const isIo=call=>ts.isPropertyAccessExpression(call.expression)&&['UrlFetchApp.fetch','Utilities.sleep'].includes(call.expression.getText(ast));
let changed=true;while(changed){changed=false;for(const node of nodes){if(!ts.isFunctionDeclaration(node)||asyncNames.has(node.name.text))continue;let hit=false;function scan(n){if(ts.isCallExpression(n)&&(isIo(n)||(ts.isIdentifier(n.expression)&&asyncNames.has(n.expression.text))))hit=true;ts.forEachChild(n,scan);}scan(node.body);if(hit){asyncNames.add(node.name.text);changed=true;}}}
const transformer=context=>{const visit=node=>{if(ts.isFunctionDeclaration(node)&&asyncNames.has(node.name.text)){return ts.factory.updateFunctionDeclaration(node,[...(node.modifiers||[]),ts.factory.createModifier(ts.SyntaxKind.AsyncKeyword)],node.asteriskToken,node.name,node.typeParameters,node.parameters,node.type,ts.visitNode(node.body,visit));}if(ts.isCallExpression(node)&&(isIo(node)||(ts.isIdentifier(node.expression)&&asyncNames.has(node.expression.text))))return ts.factory.createAwaitExpression(ts.visitEachChild(node,visit,context));return ts.visitEachChild(node,visit,context);};return root=>ts.visitNode(root,visit);};
const printer=ts.createPrinter({newLine:ts.NewLineKind.LineFeed});
const text=nodes.map(node=>{const result=ts.transform(node,[transformer]);const output=printer.printNode(ts.EmitHint.Unspecified,result.transformed[0],ast);result.dispose();return output;}).join('\n\n');
const forbidden=/\b(?:DriveApp|ScriptApp|HtmlService|MailApp|GmailApp)\b/;
if(forbidden.test(text))throw Error('Unexpected side-effectful dependency in AI/rule subset');
const output='/* Generated from PMH v453.62; source SHA-256 '+hash+'.\n * Regenerate with scripts/build-pmh-engine.cjs; do not edit by hand. */\nmodule.exports = function createPmhRuleEngine(services) {\nconst {PropertiesService,SpreadsheetApp,Session,Utilities,UrlFetchApp,LockService,CacheService,console}=services;\n'+text+'\nreturn {'+roots.join(',')+'};\n};\n';
new Function('module',output);
fs.mkdirSync('lib/pmh-engine',{recursive:true});fs.writeFileSync('lib/pmh-engine/rules.cjs',output);
console.log(JSON.stringify({definitions:picked.size,asyncFunctions:[...asyncNames],sourceHash:hash,bytes:Buffer.byteLength(output)}));
