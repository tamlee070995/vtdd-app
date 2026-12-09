const {test}=require('node:test');const assert=require('node:assert/strict');
const {RESET,validateOwner,assertPreserved}=require('./reset-security.cjs');
const before=[{ma_nv:'36964',password_hash:'existing-password-hash',permission:'admin',status:'Active',module_permissions:'imei',ma_st:'001',staff_name:'Owner',security_question:'encrypted',security_answer:'answer-hash',gmail:'encrypted',need_setup:'0',reset_otp_hash:'old',reset_otp_expires:'old',reset_otp_day:'old',reset_otp_count:'2'}];
test('reset changes only security details and keeps the existing password and role',()=>{
 assert.equal(Object.hasOwn(RESET,'password_hash'),false);assert.equal(Object.hasOwn(RESET,'permission'),false);
 assertPreserved(before,before.map(row=>({...row,...RESET})));
});
test('verification rejects lost accounts, changed passwords, changed grants and incomplete setup flags',()=>{
 assert.throws(()=>assertPreserved(before,[]));
 for(const patch of [{password_hash:'changed'},{permission:'mod'},{module_permissions:''},{need_setup:'0'}])assert.throws(()=>assertPreserved(before,before.map(row=>({...row,...RESET,...patch}))));
});
test('owner must exist, remain active and retain full Admin rights',()=>{
 validateOwner(before,'36964');assert.throws(()=>validateOwner(before,'missing'));
 assert.throws(()=>validateOwner([{...before[0],permission:'mod'}],'36964'));
 assert.throws(()=>validateOwner([{...before[0],status:'Standby'}],'36964'));
});
