const assert=require('node:assert/strict');
const base='https://vienthongdidong.com';
const tests=[
 {name:'Admin GET logout',path:'/api/auth/admin-logout',method:'GET',expected:'/admin/login',cookie:'vtdd_admin_token'},
 {name:'Admin POST logout',path:'/api/auth/admin-logout',method:'POST',expected:'/admin/login',cookie:'vtdd_admin_token'},
 {name:'Staff GET logout',path:'/api/auth/staff-logout',method:'GET',expected:'/',cookie:'vtdd_staff_session'},
 {name:'Staff POST logout',path:'/api/auth/staff-logout',method:'POST',expected:'/',cookie:'vtdd_staff_session'},
 {name:'Staff safe GET target with query and fragment',path:'/api/auth/staff-logout?next='+encodeURIComponent('/sticker-tcdm?mau=1#preview'),method:'GET',expected:'/sticker-tcdm?mau=1#preview',cookie:'vtdd_staff_session'},
 {name:'Staff safe POST target',path:'/api/auth/staff-logout',method:'POST',next:'/?group=may-moi',expected:'/?group=may-moi',cookie:'vtdd_staff_session'},
 {name:'External target rejected',path:'/api/auth/staff-logout?next='+encodeURIComponent('https://example.com/test'),method:'GET',expected:'/',cookie:'vtdd_staff_session'},
 {name:'Network-path target rejected',path:'/api/auth/staff-logout?next='+encodeURIComponent('//example.com/test'),method:'GET',expected:'/',cookie:'vtdd_staff_session'},
 {name:'Backslash target rejected',path:'/api/auth/staff-logout?next='+encodeURIComponent('/\\example.com/test'),method:'GET',expected:'/',cookie:'vtdd_staff_session'},
 {name:'Retired staff target normalized',path:'/api/auth/staff-logout?next=/staff',method:'GET',expected:'/',cookie:'vtdd_staff_session'},
 {name:'Anonymous admin page',path:'/admin',method:'GET',expected:'/admin/login',status:307,streamed:true},
 {name:'Anonymous admin setup page',path:'/admin/setup',method:'GET',expected:'/admin/login',status:307,streamed:true},
];
(async()=>{
 for(const item of tests){
  const options={method:item.method,redirect:'manual',headers:{Origin:base},signal:AbortSignal.timeout(20000)};
  if(item.method==='POST'){options.headers['Content-Type']='application/x-www-form-urlencoded';options.body=new URLSearchParams(item.next?{next:item.next}:{}).toString();}
  const response=await fetch(base+item.path,options);
  let location=response.headers.get('location');
  if(item.streamed && response.status===200){const html=await response.text();const match=html.match(/<meta[^>]*http-equiv="refresh"[^>]*content="\d+;url=([^"]+)"/i);assert.ok(match,item.name+' streamed redirect');location=match[1];}
  else assert.equal(response.status,item.status||303,item.name+' status');
  assert.ok(location,item.name+' location');
  const target=new URL(location,base);
  assert.equal(target.origin,base,item.name+' public origin');
  assert.equal(target.pathname+target.search+target.hash,item.expected,item.name+' target');
  if(item.cookie){const cookie=response.headers.getSetCookie().find(value=>value.startsWith(item.cookie+'='));assert.ok(cookie&&/Max-Age=0/i.test(cookie)&&/Secure/i.test(cookie)&&/HttpOnly/i.test(cookie),item.name+' cookie cleared securely');}
  console.log('PASS '+item.name+' -> '+target.href);
 }
 console.log('All '+tests.length+' public redirect checks passed.');
})().catch(error=>{console.error('FAIL:',error.message);process.exitCode=1;});
