const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const load=require('../scripts/pmh-runtime-loader.cjs'),contract=load('lib/pmh-contract.ts'),pair=load('lib/pmh-pair.ts');
const tables={Data_NV:[['Mã NV','Tên NV','Mã ST'],['3000','Test','1000'],['03000','Leading zero','01000']],Data_RSM:[['Mã ST'],['1000'],['01000']]};
function fixture(){let admin=null,payload=null;const box={exports:{}};new Function('require','module','exports',ts.transpileModule(fs.readFileSync('lib/pmh-auth.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>n==='server-only'?{}:n==='next/headers'?{cookies:async()=>({get:()=>({value:'TEST'})})}:n==='@/lib/pmh-contract'?contract:n==='@/lib/pmh-pair'?pair:n==='@/lib/admin-auth'?{getCurrentAdmin:async()=>admin}:n==='@/lib/auth-session'?{verifySignedSessionToken:(_,kind)=>{assert.equal(kind,'pmh');return payload;}}:n==='@/lib/pmh-master'?{getPmhDirectory:async()=>tables}:n==='@/lib/staff-store'?{findStaffByMaNV:async()=>({maST:'1000'})}:require(n),box,box.exports);return{read:box.exports.currentPmhActor,pair:p=>{payload=p;},admin:p=>{admin=p;}};}
test('entry checks the employee first, then the store, then their association', () => {
  assert.equal(pair.matchPmhPair(tables, '3000', '1000').name, 'Test');
  assert.equal(pair.matchPmhPair(tables, '03000', '01000').id, '03000');
  const expectCode = (employee, store, code) => {
    assert.throws(() => pair.matchPmhPair(tables, employee, store), error => error.code === code);
  };
  expectCode('9999', '1000', 'PMH_EMPLOYEE_NOT_FOUND');
  expectCode('9999', '9999', 'PMH_EMPLOYEE_NOT_FOUND');
  expectCode('3000', '9999', 'PMH_STORE_NOT_FOUND');
  expectCode('3000', '01000', 'PMH_PAIR_MISMATCH');
  expectCode('03000', '1000', 'PMH_PAIR_MISMATCH');
  expectCode('x', '1000', 'PMH_EMPLOYEE_INVALID');
  expectCode('3000', '', 'PMH_STORE_INVALID');
  const duplicate = { ...tables, Data_NV: [...tables.Data_NV, ['3000', 'Duplicate', '1000']] };
  assert.throws(() => pair.matchPmhPair(duplicate, '3000', '1000'), error => error.code === 'PMH_PAIR_AMBIGUOUS');
});
test('pair access never grants administrative rights and is rechecked against the directory',async()=>{const f=fixture();await assert.rejects(f.read(),e=>e.code==='PMH_PAIR_REQUIRED');f.pair({sub:'3000',data:{store:'1000',review:true,manage:true}});assert.equal((await f.read()).review,false);assert.equal((await f.read()).manage,false);f.pair({sub:'3000',data:{store:'01000'}});await assert.rejects(f.read(),e=>e.code==='PMH_PAIR_MISMATCH');});
test('management still uses the current web grants and mandatory security setup',async()=>{const f=fixture();f.admin({maNV:'123',name:'Reviewer',isAdmin:false,actions:['pmh-review']});assert.equal((await f.read()).review,true);assert.equal((await f.read()).manage,false);f.admin({maNV:'123',isAdmin:false,actions:[]});assert.equal((await f.read()).review,false);f.admin({maNV:'123',isAdmin:false,actions:['pmh-manage']});assert.equal((await f.read()).manage,true);f.admin({forceSetup:true});await assert.rejects(f.read(),e=>e.code==='STAFF_SETUP_REQUIRED');});
