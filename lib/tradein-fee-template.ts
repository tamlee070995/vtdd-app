import { PassThrough, Readable } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { feeDataGuide, type FeeImportGuide } from "./tradein-fee-import-guide";
import { feeTransactionImeis, type PreviewTransaction } from "./tradein-fee-preview";

export async function buildFeeImportWorkbook(guide: FeeImportGuide, rows: (string|number)[][] = []) {
  const { Workbook } = await import("exceljs");
  const book = new Workbook();
  const sheet = book.addWorksheet(guide.sheet,{ views:[{state:"frozen",ySplit:1}] });
  sheet.columns = guide.columns.map(({key,format})=>({
    header:key, width:Math.max(20, Math.min(34,key.length+4)), style:format?{numFmt:format}:undefined,
  }));
  const header = sheet.getRow(1);
  header.height = 30;
  header.font = {bold:true,color:{argb:"FFFFFFFF"}};
  header.fill = {type:"pattern",pattern:"solid",fgColor:{argb:"FF14253D"}};
  header.alignment = {vertical:"middle",wrapText:true};
  guide.columns.forEach(({detail,values},index)=>{
    header.getCell(index+1).note = {texts:[{text:detail}],margins:{insetmode:"auto"}};
    if (!values) return;
    for (let row=2; row<=(guide.formRows??50)+1; row++) {
      sheet.getCell(row,index+1).dataValidation = {
        type:"list",allowBlank:true,formulae:['"'+values.join(",")+'"'],
        showInputMessage:true,promptTitle:"Cách nhập",prompt:"Chọn một giá trị trong danh sách.",
        showErrorMessage:true,errorStyle:"stop",errorTitle:"Giá trị chưa hợp lệ",error:"Xin chọn một giá trị trong danh sách.",
      };
    }
  });
  sheet.addRows(rows);
  const help=book.addWorksheet("HUONG_DAN",{ views:[{state:"frozen",ySplit:1}] });
  help.columns=[{header:"CỘT / QUY TẮC",width:31},{header:"HƯỚNG DẪN",width:91}];
  help.getRow(1).height=25;
  help.getRow(1).font={bold:true,color:{argb:"FF14253D"}};
  help.getRow(1).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFFFD400"}};
  for (const column of guide.columns) help.addRow([column.key,column.detail]);
  for (const instruction of guide.instructions) help.addRow(["Cách nhập",instruction]);
  help.eachRow((row,number)=>{
    if (number===1) return;
    row.height=45;
    row.alignment={vertical:"middle",wrapText:true};
  });
  if(guide.examples?.length){
    const examples=book.addWorksheet("VI_DU",{views:[{state:"frozen",ySplit:2}]});
    examples.columns=guide.columns.map(()=>({width:26}));
    examples.mergeCells(1,1,1,guide.columns.length);
    examples.getCell(1,1).value="Dòng minh họa. Nhập hồ sơ thật trong trang TAO_CASE_HANG_LOAT.";
    examples.addRow(guide.columns.map(column=>column.key)).font={bold:true};
    examples.addRows(guide.examples);
    examples.eachRow(row=>{row.height=27;row.alignment={vertical:"middle",wrapText:true};});
  }
  return new Uint8Array(await book.xlsx.writeBuffer());
}

export async function streamFeeDataWorkbook(entries: PreviewTransaction[]) {
  const { stream } = await import("exceljs");
  const output = new PassThrough();
  const book = new stream.xlsx.WorkbookWriter({ stream:output, useStyles:true });
  const sheet = book.addWorksheet(feeDataGuide.sheet);
  sheet.columns = feeDataGuide.columns.map(({key,format})=>({
    header:key,width:Math.max(20,Math.min(34,key.length+4)),
    style:format&&format!=="@"&&key!=="Ngày xuất"?{numFmt:format}:undefined,
  }));
  sheet.getRow(1).font={bold:true};
  sheet.getRow(1).commit();
  void (async()=>{
    for (const [index,tx] of entries.entries()) {
      if(output.destroyed)return;
      const {oldImei,newImei}=feeTransactionImeis(tx);
      const partner=tx.partnerName&&tx.partnerName!==tx.partner?`${tx.partner} - ${tx.partnerName}`:tx.partner;
      sheet.addRow([newImei,oldImei,tx.program,tx.date,tx.sku,tx.oldModel,tx.newModel??"",`Loại ${tx.oldGrade}`,
        tx.original.base,tx.original.brand,tx.original.mwg,tx.creator??"",partner,tx.warehouse??"",tx.inspection??""]).commit();
      if(index%500===499)await setImmediate();
    }
    if(!output.destroyed)await book.commit();
  })().catch(error=>output.destroy(error));
  return Readable.toWeb(output) as ReadableStream<Uint8Array>;
}

