const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const {createRequire} = require('node:module');

const TABLES = [['stores','ma_st'],['staff','ma_nv'],['products_new','id'],['products_old','id'],['pmh_codes','pincode'],['pincode_requests','request_id'],['system_settings','key'],['admin_audit','id'],['quote_logs','id'],['checkin_customers','id']];
const RESET = Object.freeze({security_question:'',security_answer:'',gmail:'',reset_otp_hash:'',reset_otp_expires:'',reset_otp_day:'',reset_otp_count:'0',need_setup:'1'});
const digest = data => crypto.createHash('sha256').update(data).digest('hex');
const canonical = value => JSON.stringify(value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])) : value);

function validateOwner(rows, owner) {
  const account=rows.find(row=>String(row.ma_nv)===owner);
  if(!account || String(account.permission).trim().toLowerCase()!=='admin' || String(account.status).trim().toLowerCase()!=='active') throw Error('Owner must be an active Admin');
}
function assertPreserved(before,after) {
  if(before.length!==after.length) throw Error('Staff row count changed');
  const byId=new Map(after.map(row=>[String(row.ma_nv),row]));
  for(const row of before) {
    const actual=byId.get(String(row.ma_nv));if(!actual)throw Error('Staff row missing');
    for(const key of Object.keys(row)) {
      if(key in RESET || key==='updated_at')continue;
      if(canonical(row[key])!==canonical(actual[key]))throw Error('A preserved staff field changed: '+key);
    }
    for(const [key,value] of Object.entries(RESET))if(String(actual[key]??'')!==value)throw Error('Security reset incomplete');
  }
}
function saveJson(file,value) {fs.writeFileSync(file,JSON.stringify(value,null,2),{mode:0o600});fs.chmodSync(file,0o600);}

async function main() {
  if(process.getuid?.()!==0)throw Error('Run with sudo');
  const [phase,directory,owner='36964']=process.argv.slice(2);
  if(!['backup','preflight','apply'].includes(phase) || !directory?.startsWith('/var/lib/vtdd/security-migration/')) throw Error('Invalid phase or backup directory');
  const appRequire=createRequire('/srv/vtdd/current/package.json');
  appRequire('@next/env').loadEnvConfig('/srv/vtdd/current',false,{info(){},error(){}});
  const base=process.env.SUPABASE_URL.trim().replace(/\/+$/,'').replace(/\/rest\/v1$/i,'');
  const auth={apikey:process.env.SUPABASE_SERVICE_ROLE_KEY,Authorization:'Bearer '+process.env.SUPABASE_SERVICE_ROLE_KEY};
  async function request(resource,options={}) {
    const response=await fetch(base+'/rest/v1/'+resource,{...options,headers:{...auth,...options.headers},signal:AbortSignal.timeout(45000)});
    if(!response.ok)throw Error('Database request failed: HTTP '+response.status+' ('+resource.split('?')[0]+')');
    return response;
  }
  async function all(table,primaryKey) {
    const head=await request(table+'?select='+primaryKey,{method:'HEAD',headers:{Prefer:'count=exact'}});
    const expected=Number(head.headers.get('content-range')?.split('/')[1]);
    if(!Number.isSafeInteger(expected))throw Error('Missing exact table count');
    const rows=[];
    for(let offset=0;offset<expected;offset+=500) {
      const query=new URLSearchParams({select:'*',order:primaryKey+'.asc',limit:'500',offset:String(offset)});
      const batch=await (await request(table+'?'+query)).json();
      if(!batch.length)throw Error('Incomplete table snapshot');rows.push(...batch);
    }
    if(rows.length!==expected || new Set(rows.map(row=>String(row[primaryKey]))).size!==expected)throw Error('Table count or primary key mismatch');
    return rows;
  }
  if(phase==='backup') {
    fs.mkdirSync(directory,{recursive:true,mode:0o700});fs.chmodSync(directory,0o700);
    if(fs.existsSync(path.join(directory,'manifest.json')))throw Error('Backup already exists');
    const manifest={version:1,createdAt:new Date().toISOString(),owner,phase:'backing-up',tables:{},files:{}};
    for(const [table,primaryKey] of TABLES) {
      let rows;
      try {rows=await all(table,primaryKey);}catch(error){if(table==='checkin_customers' && /HTTP 404/.test(error.message)){manifest.tables[table]={optionalMissing:true};continue;}throw error;}
      if(table==='staff')validateOwner(rows,owner);
      const content=Buffer.from(JSON.stringify(rows));
      const compressed=zlib.gzipSync(content);const name=table+'.json.gz';
      fs.writeFileSync(path.join(directory,name),compressed,{mode:0o600});
      manifest.tables[table]={primaryKey,count:rows.length,digest:digest(content)};manifest.files[name]=digest(compressed);
      console.log('Backup '+table+': '+rows.length+' rows');
    }
    const {google}=appRequire('googleapis');
    const googleAuth=new google.auth.GoogleAuth({credentials:{client_email:process.env.GOOGLE_CLIENT_EMAIL,private_key:process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g,'\n')},scopes:['https://www.googleapis.com/auth/spreadsheets.readonly']});
    const sheetsApi=google.sheets({version:'v4',auth:googleAuth});
    const sheet=await sheetsApi.spreadsheets.get({spreadsheetId:process.env.SPREADSHEET_ID,includeGridData:false},{timeout:60000});
    const valueRanges=[];
    // Fetch values/formulas per sheet, excluding millions of formatted empty cells.
    for(const tab of sheet.data.sheets||[]) {
      const range="'"+tab.properties.title.replace(/'/g,"''")+"'";
      const result=await sheetsApi.spreadsheets.values.get({spreadsheetId:process.env.SPREADSHEET_ID,range,valueRenderOption:'FORMULA',dateTimeRenderOption:'SERIAL_NUMBER'},{timeout:60000});
      valueRanges.push(result.data);
    }
    const sheetData=zlib.gzipSync(Buffer.from(JSON.stringify({metadata:sheet.data,valueRanges})));
    fs.writeFileSync(path.join(directory,'google-sheet.json.gz'),sheetData,{mode:0o600});manifest.files['google-sheet.json.gz']=digest(sheetData);
    console.log('Google Sheet: metadata and all sheet values/formulas saved ('+valueRanges.length+' sheets)');
    const env=fs.readFileSync('/etc/vtdd/app.env');fs.writeFileSync(path.join(directory,'app.env.before'),env,{mode:0o600});manifest.files['app.env.before']=digest(env);
    manifest.phase='backed-up';saveJson(path.join(directory,'manifest.json'),manifest);
    console.log('Backup completed; no database changes made');return;
  }
  const manifest=JSON.parse(fs.readFileSync(path.join(directory,'manifest.json'),'utf8'));
  if(manifest.phase!=='backed-up' || manifest.owner!==owner || !fs.existsSync(path.join(directory,'offsite-verified')))throw Error('Verified offsite backup required');
  for(const [name,expected] of Object.entries(manifest.files))if(digest(fs.readFileSync(path.join(directory,name)))!==expected)throw Error('Backup checksum mismatch');
  const oldRows=JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(directory,'staff.json.gz'))));
  validateOwner(oldRows,owner);
  const current=await all('staff','ma_nv');
  if(digest(Buffer.from(JSON.stringify(current)))!==manifest.tables.staff.digest)throw Error('Staff changed since backup; make a fresh backup');
  if(digest(fs.readFileSync('/etc/vtdd/app.env'))!==manifest.files['app.env.before'])throw Error('Environment changed since backup');
  function accountQuery(row) {
    const query=new URLSearchParams({select:'ma_nv'});
    for(const column of ['ma_nv','password_hash','security_question','security_answer','gmail','need_setup']) query.set(column,row[column]==null?'is.null':'eq.'+String(row[column]));
    return query;
  }
  // Check every conditional selector before touching the key or account data.
  for(const row of oldRows)if((await (await request('staff?'+accountQuery(row))).json()).length!==1)throw Error('Staff preflight failed');
  if(phase==='preflight'){console.log('Conditional selectors verified: '+oldRows.length+' accounts; no changes made');return;}
  const fieldKey=crypto.randomBytes(32).toString('hex'),sessionKey=crypto.randomBytes(32).toString('hex');
  const keyRecovery={createdAt:new Date().toISOString(),FIELD_ENCRYPTION_KEY:fieldKey,AUTH_SESSION_SECRET:sessionKey};
  saveJson(path.join(directory,'new-keys.private.json'),keyRecovery);
  const original=fs.readFileSync('/etc/vtdd/app.env','utf8');
  const next=original.replace(/^FIELD_ENCRYPTION_KEY\s*=.*(?:\r?\n|$)/gm,'').replace(/^AUTH_SESSION_SECRET\s*=.*(?:\r?\n|$)/gm,'')+'\nFIELD_ENCRYPTION_KEY='+fieldKey+'\nAUTH_SESSION_SECRET='+sessionKey+'\n';
  fs.writeFileSync('/etc/vtdd/app.env.new',next,{mode:0o640});
  const previous=fs.statSync('/etc/vtdd/app.env');fs.chownSync('/etc/vtdd/app.env.new',previous.uid,previous.gid);fs.chmodSync('/etc/vtdd/app.env.new',0o640);fs.renameSync('/etc/vtdd/app.env.new','/etc/vtdd/app.env');
  manifest.phase='keys-installed';manifest.completedAccounts=0;saveJson(path.join(directory,'manifest.json'),manifest);
  for(const row of oldRows) {
    const query=accountQuery(row);
    const response=await request('staff?'+query,{method:'PATCH',headers:{'Content-Type':'application/json',Prefer:'return=representation'},body:JSON.stringify(RESET)});
    const changed=await response.json();if(changed.length!==1)throw Error('Concurrent staff change; stopped without retry');
    manifest.completedAccounts++;saveJson(path.join(directory,'manifest.json'),manifest);
  }
  assertPreserved(oldRows,await all('staff','ma_nv'));
  for(const [table,primaryKey] of TABLES) {
    if(table==='staff' || manifest.tables[table].optionalMissing)continue;
    if(digest(Buffer.from(JSON.stringify(await all(table,primaryKey))))!==manifest.tables[table].digest)throw Error('Another table changed: '+table);
  }
  manifest.phase='completed';manifest.completedAt=new Date().toISOString();saveJson(path.join(directory,'manifest.json'),manifest);
  console.log('Security reset completed: '+manifest.completedAccounts+' accounts');
  console.log('Passwords, permissions and other tables verified unchanged');
}

module.exports={RESET,validateOwner,assertPreserved};
if(require.main===module)main().catch(error=>{console.error('MIGRATION STOPPED:',error.message);process.exitCode=1;});
