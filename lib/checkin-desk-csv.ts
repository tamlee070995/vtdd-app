import { CheckinError } from "./checkin-desk";

const columnKey=(value:string)=>value.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/đ/g,"d").replace(/[^a-z0-9]/g,"");

export function parseCheckinDeskCsv(csv:string) {
  const data=csv.replace(/^\uFEFF/,"");
  const first=data.split(/\r?\n/,1)[0];
  const delimiter=first.includes("\t")?"\t":first.includes(";")&&!first.includes(",")?";":",";
  let cell="",row:string[]=[],line=1,start=1,quoted=false;
  const rows:{cells:string[];line:number}[]=[];
  const endRow=()=>{
    row.push(cell);
    if(row.some(value=>value.trim()))rows.push({cells:row,line:start});
    row=[];cell="";start=line+1;
    if(rows.length>20_001)throw new CheckinError("Mỗi tập tin nhận tối đa 20 ngàn khách.");
  };
  for(let i=0;i<data.length;i++){
    const char=data[i];
    if(quoted){
      if(char==='"'&&data[i+1]==='"'){cell+='"';i++;}
      else if(char==='"')quoted=false;
      else {cell+=char;if(char==="\n")line++;}
    }else if(char==='"'&&cell==="")quoted=true;
    else if(char===delimiter){row.push(cell);cell="";}
    else if(char==="\n"||char==="\r"){if(char==="\r"&&data[i+1]==="\n")i++;endRow();line++;}
    else cell+=char;
  }
  if(quoted)throw new CheckinError("Tập tin CSV có ô chưa đóng dấu ngoặc kép.");
  endRow();
  const headers=rows.shift()?.cells.map(columnKey)??[];
  const name=headers.findIndex(item=>["tenkh","tenkhachhang","hoten","ten"].includes(item));
  const phone=headers.findIndex(item=>["sdt","sodienthoai","dienthoai"].includes(item));
  const order=headers.indexOf("maso");
  if(name<0||phone<0)throw new CheckinError("Tập tin cần cột Tên KH và SĐT. Có thể thêm cột Mã SO.");
  if(!rows.length)throw new CheckinError("Tập tin chưa có danh sách khách.");
  return rows.map(({cells,line})=>({name:cells[name],phone:cells[phone],orderCode:cells[order],line}));
}

const csvCell=(value:unknown)=>{
  let cell=String(value??"");
  if(/^[=+@\-\t\r]/.test(cell))cell="'"+cell;
  return '"'+cell.replace(/"/g,'""')+'"';
};
const clock=new Intl.DateTimeFormat("vi-VN",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"medium"});
const date=(value:unknown)=>typeof value==="string"&&value?clock.format(Date.parse(value)):"";
export const checkinCsvTemplate="\uFEFFTên KH,SĐT,Mã SO\r\n";
export function checkinResultsCsv(rows: Record<string,unknown>[]) {
  const headings=["STT","Tên KH","SĐT","Mã SO","Tình trạng","Giờ check-in","Người check-in","Giờ hủy","Người hủy"];
  return "\uFEFF"+[headings,...rows.map(row=>[row.number,row.name,row.phone,row.orderCode,
    row.cancelledAt?"Hủy":row.number?"Đã check-in":"Chưa check-in",date(row.checkedAt),row.checkedBy,date(row.cancelledAt),row.cancelledBy])]
    .map(row=>row.map(csvCell).join(",")).join("\r\n");
}
