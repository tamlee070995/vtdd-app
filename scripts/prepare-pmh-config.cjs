// Keep the source export private. Transfer only PMH runtime configuration, never
// old GAS sessions, password pepper, administrator passwords or Telegram leftovers.
const fs=require('node:fs');
const input=process.argv[2],output=process.argv[3];if(!input||!output)throw Error('Usage: node scripts/prepare-pmh-config.cjs <complete-export.json> <private-native-config.json>');
const data=JSON.parse(fs.readFileSync(input,'utf8'));
if(!data.complete||data.project!=='1Q5K8JPs-JseLYhZGZkwPm88ei7B6jDVPwR_b_vEj5uuFRFEfHDTuKaJO')throw Error('A complete source-project export is required');
const allowed=/^(AI_|GEMINI_|LINE_|EVENT_|PMH_DAILY_)/;
const properties=Object.fromEntries(Object.entries(data.properties).filter(([key])=>allowed.test(key)));
for(const prefix of ['AI_PROMPT_NGOAIDS','AI_PROMPT_CHIENGIA_ECOSWAP']){const count=Number(properties[prefix+'_PART_COUNT']||0);if(count&&Array.from({length:count},(_,i)=>typeof properties[prefix+'_PART_'+i]==='string').some(x=>!x))throw Error('Prompt chunks incomplete');}
fs.writeFileSync(output,JSON.stringify({complete:true,sourceExportedAt:data.exportedAt,properties},null,2),{mode:0o600});
console.log(JSON.stringify({prepared:true,properties:Object.keys(properties).length,hasDailyWindow:typeof properties.PMH_DAILY_START==='string'&&typeof properties.PMH_DAILY_END==='string',oldAuthenticationImported:false}));
