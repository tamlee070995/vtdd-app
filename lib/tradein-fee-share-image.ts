type SummaryRow = { label: string; value: string };
export type FeeShareCard = { title:string; rows:SummaryRow[] };
export type FeeShareSummary = {
  number:string; imei:string; cards:FeeShareCard[]; amount:string; amountLabel:string; details:string[];
};

function createSummaryPng(summary: FeeShareSummary) {
  const width=1040;
  const bottom=summary.cards.length?540:188;
  const height=bottom+108+summary.details.length*25;
  const canvas=document.createElement("canvas");
  canvas.width=width*2; canvas.height=height*2;
  const context=canvas.getContext("2d");
  if(!context) throw new Error("Trình duyệt chưa tạo được hình.");
  const ctx=context;
  ctx.scale(2,2);
  ctx.textBaseline="middle";
  ctx.fillStyle="#f3f6fa";ctx.fillRect(0,0,width,height);

  function box(x:number,y:number,w:number,h:number,fill:string,stroke=fill) {
    ctx.beginPath();ctx.roundRect(x,y,w,h,13);
    ctx.fillStyle=fill;ctx.fill();ctx.strokeStyle=stroke;ctx.stroke();
  }
  function write(value:string,x:number,y:number,maxWidth:number,size:number,weight:number,color:string,align:CanvasTextAlign="left") {
    ctx.fillStyle=color;ctx.font=weight+" "+size+"px Roboto, Arial, sans-serif";ctx.textAlign=align;
    ctx.fillText(value,x,y,maxWidth);
  }

  box(22,20,996,91,"#0b1526");
  write("TÓM TẮT HỒ SƠ CHÊNH LỆCH PHÍ",44,54,944,28,750,"#ffd400");
  write(summary.number,44,88,944,17,650,"#fff");
  box(22,125,996,48,"#fff","#d9e4f0");
  write("IMEI / Sê ri   "+summary.imei,42,149,950,18,700,"#233752");

  summary.cards.forEach((card,index)=>{
    const x=22+index*506;
    box(x,188,490,332,"#fff","#d9e4f0");
    box(x,188,490,48,index?"#fff4cf":"#eaf4ff");
    write(card.title,x+16,212,460,20,750,index?"#6d4900":"#174981");
    card.rows.forEach(({label,value},i)=>{
      const y=260+i*43;
      ctx.strokeStyle="#e4ebf3";ctx.beginPath();ctx.moveTo(x+14,y+19);ctx.lineTo(x+476,y+19);ctx.stroke();
      write(label,x+16,y,135,15,550,"#4a6079");
      write(value,x+474,y,320,16,750,"#142338","right");
    });
  });

  box(22,bottom,996,height-bottom-20,"#fff7db","#e9bb47");
  write(summary.amountLabel,43,bottom+34,650,19,750,"#5d4304");
  write(summary.amount,994,bottom+37,326,32,800,"#10365b","right");
  summary.details.forEach((line,index)=>write(line,43,bottom+67+index*25,943,16,550,"#384d64"));
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>{
    if(blob) resolve(blob);
    else reject(new Error("Chưa tạo được hình PNG."));
  },"image/png"));
}

export async function copyFeeSummaryImage(summary: FeeShareSummary) {
  const image=createSummaryPng(summary);
  if(navigator.clipboard?.write&&typeof ClipboardItem!=="undefined"){
    try {
      await navigator.clipboard.write([new ClipboardItem({"image/png":image})]);
      return "Đã sao chép hình. Bạn có thể dán vào tin nhắn gởi cửa hàng.";
    } catch {
      // Some browsers disallow writing PNG even when running on HTTPS.
    }
  }
  const url=URL.createObjectURL(await image);
  const link=document.createElement("a");
  link.href=url;link.download=summary.number.replace(/[^a-z0-9-]/gi,"-")+".png";
  link.click();
  window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  return "Trình duyệt chưa cho sao chép hình. Đã tải hình PNG để bạn gởi cửa hàng.";
}

