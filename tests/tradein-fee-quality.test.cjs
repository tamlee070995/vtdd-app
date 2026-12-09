const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {test}=require("node:test");
const load=require("../scripts/pmh-runtime-loader.cjs");

test("grade deviation rates use active transactions while historical support uses settled cases",t=>{
  process.env.VTDD_TRADEIN_FEE_DB=":memory:";
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"fee-quality-")),file=path.join(dir,"source.json");
  process.env.VTDD_TRADEIN_FEE_SNAPSHOT=file;
  t.after(()=>{fs.unlinkSync(file);fs.rmdirSync(dir);});
  const tx={partner:"25264",partnerName:"Điện máy Xanh",date:"2026-11-15",warehouse:"Siêu thị A",creator:"1234 - Nhân viên A"};
  const imei=n=>String(n).padStart(15,"0");
  fs.writeFileSync(file,JSON.stringify({full:true,prices:[],rules:[],listPrices:[],transactions:[
    {...tx,imei:imei(1)},{...tx,imei:imei(1)},{...tx,imei:imei(2)},
    {...tx,imei:imei(3),creator:undefined},{...tx,imei:imei(4),warehouse:"Siêu thị B",creator:"1235 - Nhân viên B"},
    {...tx,imei:imei(5),historical:true},
  ]}));
  const db=load("lib/tradein-fee-db.ts").tradeinFeeDatabase();
  const {feeQualityReport,feeSupportHistory}=load("lib/tradein-fee-quality.ts");
  const insert=db.prepare("INSERT INTO fee_cases(id,owner,partner,imei,status,revision,created_at,updated_at,payload) VALUES(?,?,?,?,?,1,?,?,?)");
  function save(id,index,status,props={}){
    insert.run(id,"pbh",tx.partner,imei(index),status,tx.date,tx.date,JSON.stringify({
      date:tx.date,oldGrade:"2",grade:"Loại 4",settlement:null,...props,
    }));
  }
  save("current",1,"category");
  save("same-grade",2,"done",{grade:"2",settlement:{decision:"none",supported:0}});
  save("TCDM-"+imei(6)+"-1234",6,"done",{date:"2026-10-15",gas:{warehouse:"siêu thị A"},settlement:{decision:"partial",supported:150000}});
  save("TCDM-"+imei(7)+"-1236",7,"done",{gas:{warehouse:"Siêu thị A"},settlement:{decision:"full",supported:300000}});
  save("unlinked",8,"draft",{gas:{warehouse:"Siêu thị A"},settlement:{decision:"partial",supported:90000}});
  const admin={id:"admin",name:"Quản trị",role:"admin"};
  const report=feeQualityReport(admin,"2026-11","25264",db);
  assert.deepEqual([report.total,report.coveredStaff,report.recorded,report.matched],[4,3,2,1]);
  const shop=report.shops.find(row=>row.name==="Siêu thị A");
  assert.deepEqual([shop.total,shop.matched,shop.recorded,shop.supported],[3,1,2,1]);
  const staff=report.staff.find(row=>row.key==="1234");
  assert.deepEqual([staff.total,staff.matched,staff.recorded],[2,1,1]);
  assert.equal(report.staff.find(row=>row.key==="1236").total,0);
  assert.equal(feeQualityReport(admin,"2026-10","",db).total,0);
  assert.throws(()=>feeQualityReport({id:"dt",name:"Đối tác",role:"partner"},"","",db),{status:403});
  assert.deepEqual(feeSupportHistory("current",db),{
    store:{name:"Siêu thị A",count:2},staff:{name:"Nhân viên A",code:"1234",count:1},
  });
  assert.equal(feeSupportHistory("unlinked",db)?.staff,undefined);
});

test("partners see prior support only for cases they can view",()=>{
  delete process.env.VTDD_TRADEIN_FEE_SNAPSHOT;
  const db=load("lib/tradein-fee-db.ts").tradeinFeeDatabase();
  const {getTradeinFeeCase}=load("lib/tradein-fee-cases.ts");
  const insert=db.prepare("INSERT INTO fee_cases(id,owner,partner,imei,status,revision,created_at,updated_at,partner_visible,payload) VALUES(?,?,?,?,?,1,?,?,?,?)");
  function add(number,partner,status,visible,oldGrade="3"){
    const id="partner-history-"+number,imei=String(number).padStart(15,"0"),date="2026-11-15";
    insert.run(id,"pbh",partner,imei,status,date,date,visible,JSON.stringify({
      date,oldGrade,grade:"4",mode:"difference",calculation:{mode:"difference",amount:200000},
      sourceWarehouse:"Siêu thị cùng tên",sourceCreator:"4567 - Nhân viên thử",
      settlement:status==="done"?{decision:"partial",supported:50000,remaining:150000}:null,
    }));
    return id;
  }
  const current=add(41,"25264","partner",1);
  add(42,"25264","done",1);
  add(43,"56542","done",1);
  add(44,"25264","done",0);
  add(45,"25264","done",1,"2");
  const partner={id:"dt",name:"Đối tác",role:"partner",partner:"25264"};
  assert.deepEqual(getTradeinFeeCase(partner,current,db).supportHistory,{
    store:{name:"Siêu thị cùng tên",count:1},
    staff:{name:"Nhân viên thử",code:"4567",count:1},
  });
  const admin={id:"admin",name:"Quản trị",role:"admin"};
  assert.equal(getTradeinFeeCase(admin,current,db).supportHistory?.staff?.count,4);
});
