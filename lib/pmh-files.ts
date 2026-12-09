import "server-only";
import { createHash,createHmac } from "node:crypto";
import { google } from "googleapis";
import { PmhError } from "@/lib/pmh-contract";
import { pmhGoogleAuth } from "@/lib/pmh-master";
import type { PmhFile } from "@/lib/pmh-store";

export type PmhUpload = {data:string;name:string;type:string};
export function pmhFileFingerprint(input:PmhUpload):PmhFile {return{url:"",name:input.name,type:input.type,digest:createHash("sha256").update(Buffer.from(input.data.split(",")[1],"base64")).digest("hex")};}
export function checkPmhUpload(value:unknown,imageOnly=false):PmhUpload {
  if(!value||typeof value!=="object")throw new PmhError("Xin đính kèm hồ sơ.");
  const file=value as PmhUpload;
  if(typeof file.name!=="string"||file.name.length>200||typeof file.type!=="string"||typeof file.data!=="string"||file.data.length>6000000)throw new PmhError("Tập tin chưa hợp lệ hoặc quá lớn (tối đa 4 MB).");
  const mime=["image/jpeg","image/png","image/webp","application/pdf","audio/mpeg","audio/mp4","audio/wav","audio/ogg","audio/webm"];
  const match=file.data.match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/);
  if(!match||match[1]!==file.type||!mime.includes(file.type)||(imageOnly&&!file.type.startsWith("image/")))throw new PmhError("Định dạng hồ sơ chưa được hỗ trợ.");
  const data=Buffer.from(match[2],"base64");
  const valid=file.type==="image/jpeg"?data[0]===255&&data[1]===216&&data[2]===255:file.type==="image/png"?data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):file.type==="image/webp"?data.subarray(0,4).toString()==="RIFF"&&data.subarray(8,12).toString()==="WEBP":file.type==="application/pdf"?data.subarray(0,5).toString()==="%PDF-":file.type==="audio/wav"?data.subarray(0,4).toString()==="RIFF"&&data.subarray(8,12).toString()==="WAVE":file.type==="audio/ogg"?data.subarray(0,4).toString()==="OggS":file.type==="audio/webm"?data.subarray(0,4).equals(Buffer.from([26,69,223,163])):file.type==="audio/mp4"?data.subarray(4,8).toString()==="ftyp":data.subarray(0,3).toString()==="ID3"||(data[0]===255&&(data[1]&224)===224);
  if(!valid||data.length<16||data.length>4000000)throw new PmhError("Nội dung tập tin không khớp định dạng hoặc quá lớn.");
  return file;
}
export async function uploadPmhFile(input:PmhUpload):Promise<PmhFile> {
  const cloud=process.env.CLOUDINARY_CLOUD_NAME,key=process.env.CLOUDINARY_API_KEY,secret=process.env.CLOUDINARY_API_SECRET;
  if(!cloud||!key||!secret)throw new PmhError("Chưa nối được nơi lưu hồ sơ.",503);
  const timestamp=Math.floor(Date.now()/1000),folder=`${process.env.CLOUDINARY_FOLDER||"vtdd"}/pmh`;
  const digest=pmhFileFingerprint(input).digest!;
  const publicId=`${digest}-${timestamp}-${createHmac("sha256",secret).update(input.name).digest("hex").slice(0,12)}`;
  const fields={folder,public_id:publicId,timestamp};
  const signature=createHash("sha1").update(Object.entries(fields).map(([k,v])=>`${k}=${v}`).join("&")+secret).digest("hex");
  const body=new FormData();body.set("file",input.data);body.set("api_key",key);body.set("signature",signature);for(const [k,v] of Object.entries(fields))body.set(k,String(v));
  const response=await fetch(`https://api.cloudinary.com/v1_1/${cloud}/auto/upload`,{method:"POST",body,signal:AbortSignal.timeout(45000)});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data?.secure_url)throw new PmhError("Chưa lưu được hồ sơ đính kèm. Xin thử lại.",503);
  return{url:String(data.secure_url),name:input.name,type:input.type,digest};
}
export async function readPmhFile(file:PmhFile) {
  if(/^[a-zA-Z0-9_-]{10,150}$/.test(file.url)) {
    const api=google.drive({version:"v3",auth:pmhGoogleAuth(["https://www.googleapis.com/auth/drive.readonly"])});
    let response;
    try{response=await api.files.get({fileId:file.url,alt:"media"},{responseType:"arraybuffer"});}
    catch(error){const code=(error as {code?:number}).code;if(code===404)throw new PmhError("Hình lưu cũ không còn truy cập được từ nguồn.",404);if(code===403)throw new PmhError("Chưa đọc được hình lưu cũ bằng quyền hiện có.",403);throw new PmhError("Chưa nối được nơi lưu hình cũ. Xin thử lại.",503);}
    const bytes=Buffer.from(response.data as ArrayBuffer);
    if(bytes.length>8000000)throw new PmhError("Tập tin lưu cũ quá lớn.",413);
    return{bytes,type:String(response.headers["content-type"]||file.type||"application/octet-stream")};
  }
  const url=new URL(file.url);
  const cloud=process.env.CLOUDINARY_CLOUD_NAME;
  if(url.protocol!=="https:"||url.hostname!=="res.cloudinary.com"||!cloud||!url.pathname.startsWith(`/${cloud}/`))throw new PmhError("Địa chỉ hồ sơ chưa hợp lệ.",400);
  const response=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(25000)});
  if(!response.ok)throw new PmhError("Chưa đọc được hồ sơ.",503);
  const data=await response.arrayBuffer();if(data.byteLength>8000000)throw new PmhError("Tập tin quá lớn.",413);
  return{bytes:Buffer.from(data),type:String(response.headers.get("content-type")||file.type)};
}
