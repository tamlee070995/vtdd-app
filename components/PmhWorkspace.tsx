"use client";
import { PMH_PATH } from "@/lib/pmh-path";
import NextImage from "next/image";
import { useCallback,useEffect,useId,useRef,useState,type ReactNode } from "react";
import PmhAudit from "./PmhAudit";
import PmhEvidencePreview from "./PmhEvidencePreview";
import PmhDashboard from "./PmhDashboard";
import PmhManagement from "./PmhManagement";
import { PmhWindowNotice, usePmhWindow } from "./PmhWindow";
import AdminProfileButton from "./AdminProfileButton";
import UiFeedbackDialog from "@/components/UiFeedbackDialog";
import { requestJson,clientErrorMessage,RequestJsonError } from "@/lib/client-request";
import { normalizePmhRamRom,PMH_IDENTICAL_IMEI_MESSAGE,PMH_RAM_ROM,PMH_RAM_ROM_MESSAGE,type PmhActor,type PmhEntryView,type PmhFlow } from "@/lib/pmh-contract";
import type { PmhRecord } from "@/lib/pmh-store";
import type { PmhAdminView } from "@/lib/admin-navigation";
import { PmhImeiInput,PmhMenu,PmhModelPicker,PmhPhotoCard,PmhPublicHeading,PmhSteps,pmhImeiError,pmhViewTitle } from "./PmhFormFields";
import { PmhLoading,PmhRecentCases,PmhUserMenu,pmhStatusNames } from "./PmhChrome";
import PushToggle from "./PushToggle";
import styles from "./PmhWorkspace.module.css";
type Upload={name:string;type:string;data:string};
type Bootstrap={actor:PmhActor;identity:{store:string;storeName:string;employeeName:string}|null;identityMessage:string;models:string[];oldModels:string[];active:boolean};
type List={items:PmhRecord[];total:number;page:number;pages:number;actor?:PmhActor};
const emptyList: List = { items: [], total: 0, page: 1, pages: 1 };
const oldPhonePhotos = [
  { label:"Mặt trước sáng, thấy IMEI trên màn hình", samples:["front-imei"], mark:"1" },
  { label:"Màn hình thông tin thiết bị", samples:["device-info"], mark:"2" },
];
const newPhonePhoto={label:"Hình IMEI máy mới",samples:["new-imei"],mark:"7"};
const reviewReasonExamples=[
  {label:"Hình chưa đúng mẫu",text:"Hình chụp chưa đúng mẫu. Xin coi mẫu và chụp lại các mục được đánh dấu."},
  {label:"IMEI chưa khớp",text:"Số IMEI trên ảnh chưa khớp với số ghi trong hồ sơ. Xin kiểm tra và gởi lại ảnh thấy rõ IMEI."},
  {label:"Thiếu chứng từ",text:"Hồ sơ thiếu chứng từ để xét cấp PMH. Xin gởi bổ túc các mục được đánh dấu."},
  {label:"Gởi sai mục",text:"Hồ sơ được gởi sai mục. Xin kiểm tra và gởi lại đúng mục Máy ngoài danh sách hoặc Chiến giá."},
  {label:"Chưa đủ điều kiện",text:"Hồ sơ chưa đủ điều kiện cấp PMH theo thể lệ chương trình."},
];
type PhotoSample={label:string;names:string[];mark?:string;loaded:string[];failed:boolean};
const statusNames=pmhStatusNames;
function Modal({title,children,onClose}:{title:string;children:ReactNode;onClose:()=>void}){const ref=useRef<HTMLDialogElement>(null),heading=useId();useEffect(()=>{const previous=document.activeElement,node=ref.current;node?.showModal();const viewport=window.visualViewport;const resize=()=>{if(!node||!viewport)return;node.style.maxHeight=Math.max(120,viewport.height-24)+"px";node.style.top=(viewport.offsetTop+viewport.height/2)+"px";node.style.left=(viewport.offsetLeft+viewport.width/2)+"px";};resize();viewport?.addEventListener("resize",resize);viewport?.addEventListener("scroll",resize);return()=>{viewport?.removeEventListener("resize",resize);viewport?.removeEventListener("scroll",resize);node?.close();if(previous instanceof HTMLElement&&previous.isConnected)previous.focus();};},[]);return <dialog ref={ref} className={styles.modal} aria-labelledby={heading} onCancel={e=>{e.preventDefault();onClose();}}><header className={styles.modalHead}><h2 id={heading}>{title}</h2><button type="button" aria-label="Đóng" onClick={onClose}>×</button></header><div className={styles.modalBody}>{children}</div></dialog>;}

function PmhWaitingCard({record,checking,error,onRefresh}:{record:PmhRecord;checking:boolean;error:string;onRefresh:()=>void}) {
  const stage=record.deliveryPending?2:1;
  return <section className={styles.pmhWaitingCard} aria-label="Tiến trình cấp PMH">
    <div className={styles.waitingTop}><span><i aria-hidden="true"/>{stage===2?"Đang cập nhật":"Đang chờ duyệt"}</span><small>{record.flow==="ChienGia"?"Chiến giá":"Máy ngoài danh sách"}</small></div>
    <div className={styles.waitingOrb}><NextImage src="/pmh/mwgswap.png" width={52} height={52} alt="MWGSWAP" unoptimized/></div>
    <div className={styles.waitingMessage} role="status">
      <h3>{stage===2?"Đang ghi nhận mã PMH":"Hồ sơ đang được xét"}</h3>
      <p>Kết quả sẽ tự hiện ở đây. Bạn cũng có thể quay lại mục Hồ sơ để coi sau.</p>
    </div>
    <div className={styles.waitingTrack} aria-hidden="true"/>
    <ol className={styles.waitingSteps}>
      {["Đã nhận hồ sơ","Xét hồ sơ","Nhận PMH"].map((label,index)=><li key={label} data-done={index<stage} aria-current={index===stage?"step":undefined}><span aria-hidden="true">{index<stage?"✓":index+1}</span>{label}</li>)}
    </ol>
    {record.reason&&<p className={styles.waitingNote}>{record.reason.replace(/quản lý/gi,"ngành hàng")}</p>}
    <div className={styles.waitingActions}>{error&&<p role="alert">{error}</p>}<button type="button" className={styles.secondary} disabled={checking} onClick={onRefresh}>{checking?"Đang kiểm tra…":"Kiểm tra lại"}</button></div>
  </section>;
}

function PmhProtectedCode({code}:{code:string}) {
  // Generated content keeps the visible value out of browser text selections.
  return <output className={`${styles.pin} ${styles.protectedPin}`}
    onContextMenu={event=>event.preventDefault()} onDragStart={event=>event.preventDefault()}
    onCopy={event=>event.preventDefault()} onCut={event=>event.preventDefault()}>
    <span role="img" aria-label={`Mã PMH ${code}`} data-code={code}/>
  </output>;
}
async function fileData(file:File):Promise<Upload>{
  if(file.size>12000000)throw new Error("Tập tin quá lớn; xin chọn tập tin dưới 12 MB.");
  const reader=()=>new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result));r.onerror=()=>reject(new Error("Chưa đọc được tập tin."));r.readAsDataURL(file);});
  if(!file.type.startsWith("image/")&&!/\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name))return{name:file.name,type:file.type,data:await reader()};
  const bitmap=typeof createImageBitmap==="function"?await createImageBitmap(file).catch(()=>null):null;
  const url=bitmap?"":URL.createObjectURL(file);
  try{
    const image=bitmap??new window.Image();
    if(image instanceof HTMLImageElement){
      image.src=url;
      try{await image.decode();}catch{throw new Error("Chưa đọc được ảnh này. Xin chụp lại hoặc chọn ảnh JPG, PNG hay WebP.");}
    }
    const width=image instanceof HTMLImageElement?image.naturalWidth:image.width;
    const height=image instanceof HTMLImageElement?image.naturalHeight:image.height;
    const ratio=Math.min(1,1500/Math.max(width,height)),canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(width*ratio));canvas.height=Math.max(1,Math.round(height*ratio));
    canvas.getContext("2d")?.drawImage(image,0,0,canvas.width,canvas.height);
    return{name:file.name.replace(/\.[^.]+$/,"")+".jpg",type:"image/jpeg",data:canvas.toDataURL("image/jpeg",.84)};
  }finally{bitmap?.close();if(url)URL.revokeObjectURL(url);}
}
const get=<T extends object>(query:string)=>requestJson<{success:boolean;message?:string}&T>("/api/pmh?"+query,{},90000);
const post=<T extends object>(body:object)=>requestJson<{success:boolean;message?:string}&T>("/api/pmh",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)},150000);
export default function PmhWorkspace({admin=false,initialView,initialAdminView="pending",onAdminViewChange}:{
  admin?:boolean;initialView?:PmhEntryView;initialAdminView?:PmhAdminView;onAdminViewChange?:(view:PmhAdminView)=>void;
}){
  const [boot,setBoot]=useState<Bootstrap|null>(null),[tab,setTab]=useState<"home"|"new"|"history"|"issued">(admin||initialView==="history"?"history":initialView==="issued"?"issued":initialView?"new":"home"),[list,setList]=useState<List>(emptyList);
  const [reviewView,setReviewView]=useState<PmhAdminView>(initialAdminView);
  const {windowInfo,reload:reloadWindow}=usePmhWindow(!admin);
  const [step,setStep]=useState<1|2>(1),[ramRom,setRamRom]=useState(""),[submitted,setSubmitted]=useState(false);
  const [issuedImei,setIssuedImei]=useState(""),[issuedSearch,setIssuedSearch]=useState("");
  const [listReady,setListReady]=useState(false);
  const [recent,setRecent]=useState<{items:PmhRecord[];total:number;ready:boolean;error:string}>({items:[],total:0,ready:false,error:""});
  const [flow,setFlow]=useState<PmhFlow>(initialView==="chien-gia"?"ChienGia":"NgoaiDS"),[competitor,setCompetitor]=useState("ECOSWAP"),[proof,setProof]=useState("image"),[modelOld,setModelOld]=useState(""),[modelNew,setModelNew]=useState(""),[imei,setImei]=useState(""),[newImei,setNewImei]=useState(""),[kind,setKind]=useState("Loại 1"),[amount,setAmount]=useState("");
  const [files,setFiles]=useState<Record<string,Upload>>({}),[seen,setSeen]=useState<Record<string,boolean>>({}),[sample,setSample]=useState<PhotoSample|null>(null),[q,setQ]=useState(""),[search,setSearch]=useState(""),[status,setStatus]=useState(""),[selected,setSelected]=useState<PmhRecord|null>(null),[stock,setStock]=useState<{denomination:string;count:number}[]>([]),[denomination,setDenomination]=useState(""),[reason,setReason]=useState(""),[slots,setSlots]=useState<number[]>([]);
  const [revealedPin,setRevealedPin]=useState(""),[revealing,setRevealing]=useState(false);
  const [reviewChoice,setReviewChoice]=useState<"approve"|"decline">("approve"),[reviewAi,setReviewAi]=useState(false);
  const [feedback,setFeedback]=useState<{tone:"loading"|"error"|"success";text:string}|null>(null),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState("");
  const [recording,setRecording]=useState(false),[micStarting,setMicStarting]=useState(false);
  const [imeiCheck,setImeiCheck]=useState<{imei:string;result:"ready"|"error";message:string}|null>(null);
  const [checkingDetail,setCheckingDetail]=useState(false),[detailError,setDetailError]=useState("");
  const detailRequest=useRef<AbortController|null>(null);
  const audio=useRef<{recorder:MediaRecorder|null;stream:MediaStream|null;timer:number|null;currentKey:string;sessionKey:string;mounted:boolean;starting:boolean}>({recorder:null,stream:null,timer:null,currentKey:"",sessionKey:"",mounted:true,starting:false});
  const oldImeiError=pmhImeiError(imei),newImeiError=pmhImeiError(newImei);
  const sameImeiError=!oldImeiError&&imei===newImei?PMH_IDENTICAL_IMEI_MESSAGE:"";
  const intent=useRef("");const pending=useRef(false);const currentPage=useRef(1),listVersion=useRef(0),opened=useRef({id:"",version:0});const canReview=admin&&Boolean(boot?.actor.review||boot?.actor.manage),eco=flow==="ChienGia"&&competitor==="ECOSWAP";
  const audit=admin&&reviewView==="audit";
  const pendingReview=admin&&reviewView==="pending";
  const management=admin&&reviewView==="settings"&&Boolean(boot?.actor.manage);
  const dashboard=admin&&reviewView==="dashboard";
  const windowClosed=Boolean(windowInfo&&windowInfo.status!=="open");
  const preflightImei=!admin&&tab==="new"&&step===2&&!windowClosed&&boot?.active&&boot.identity&&!oldImeiError?imei:"";
  const currentImeiCheck=imeiCheck?.imei===preflightImei?imeiCheck:null;
  const uploadVersion=useRef<Record<string,number>>({});
  const stepHeading=useRef<HTMLHeadingElement>(null);
  const invalidateList=useCallback(()=>{listVersion.current++;},[]);
  useEffect(()=>{if(tab==="new"&&boot)stepHeading.current?.focus();},[tab,step,boot]);
  const refresh=useCallback(async(page=currentPage.current)=>{
    if((tab!=="history"&&tab!=="issued")||management||dashboard)return;
    currentPage.current=page;
    const version=++listVersion.current;
    const query=new URLSearchParams({op:tab==="issued"?"issued":"list",q:tab==="issued"?issuedSearch:search,page:String(page)});
    if(tab==="history"){
      query.set("status",pendingReview?"Pending":status);
      query.set(admin?"review":"own","1");
      if(audit)query.set("audit","1");
    }
    const data=await get<List>(query.toString());
    if(version!==listVersion.current)return;
    setList(data);setListReady(true);
    const actor=data.actor;
    if(actor)setBoot(previous=>previous&&(previous.actor.review!==actor.review||previous.actor.manage!==actor.manage)?{...previous,actor}:previous);
  },[tab,issuedSearch,search,status,admin,audit,pendingReview,management,dashboard]);
  const initialize=useCallback(async()=>{
    setLoading(true);setError("");
    try{
      if(admin){
        const review=await get<Pick<Bootstrap,"actor"|"active">>("op=review-bootstrap");
        if(initialAdminView==="settings"&&!review.actor.manage)setReviewView("pending");
        setBoot({...review,identity:null,identityMessage:"",models:[],oldModels:[]});
      }else{setBoot(await get<Bootstrap>("op=bootstrap"));}
    }catch(e){setError(clientErrorMessage(e));}finally{setLoading(false);}
  },[admin,initialAdminView]);
  useEffect(()=>{void initialize();},[initialize]);
  useEffect(()=>{
    if(!preflightImei)return;
    const request=new AbortController();
    const timer=setTimeout(()=>{
      void requestJson<{success:boolean;message:string}>("/api/pmh?op=preflight",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"preflight",imei:preflightImei,operationId:crypto.randomUUID()}),signal:request.signal,
      },12000).then(response=>{
        if(!request.signal.aborted)setImeiCheck({imei:preflightImei,result:"ready",message:response.message});
      }).catch(error=>{
        if(request.signal.aborted)return;
        const message=error instanceof RequestJsonError&&error.code&&error.code!=="PMH_UNAVAILABLE"
          ?error.message:"Chưa kiểm tra được IMEI lúc này. Hệ thống sẽ kiểm tra lại khi gởi hồ sơ.";
        setImeiCheck({imei:preflightImei,result:"error",message});
      });
    },300);
    return()=>{clearTimeout(timer);request.abort();};
  },[preflightImei]);
  useEffect(()=>{
    if(!boot||(tab!=="history"&&tab!=="issued")||management||dashboard)return;
    void refresh(1).catch(e=>setError(clientErrorMessage(e)));
    const t=setInterval(()=>{if(document.visibilityState==="visible")void refresh().catch(()=>{});},audit?30000:10000);
    return()=>{clearInterval(t);invalidateList();};
  },[boot,refresh,tab,invalidateList,audit,management,dashboard]);
  useEffect(()=>{
    if(admin||!boot||tab!=="home")return;
    let active=true;
    const load=()=>get<List>(new URLSearchParams({op:"list",own:"1",q:"",status:"",page:"1"}).toString())
      .then(data=>{if(active)setRecent({items:data.items.slice(0,5),total:data.total,ready:true,error:""});})
      .catch(e=>{if(active)setRecent(previous=>previous.ready?previous:{...previous,error:clientErrorMessage(e)});});
    void load();
    const timer=setInterval(()=>{if(document.visibilityState==="visible")void load();},30000);
    return()=>{active=false;clearInterval(timer);};
  },[admin,boot,tab]);
  const selectedId=selected?.id,selectedStatus=selected?.status,selectedClaim=selected?.claimed_by,actorId=boot?.actor.id;
  const audioKey=[tab,step,flow,competitor,proof,selectedId||""].join(":");
  useEffect(()=>{const timer=setTimeout(()=>setSearch(q),350);return()=>clearTimeout(timer);},[q]);
  useEffect(()=>{const session=audio.current;session.mounted=true;return()=>{session.mounted=false;if(session.timer)window.clearTimeout(session.timer);if(session.recorder?.state==="recording")session.recorder.stop();session.stream?.getTracks().forEach(track=>track.stop());};},[]);
  useEffect(()=>{const session=audio.current;session.currentKey=audioKey;if(session.recorder?.state==="recording"&&session.sessionKey!==audioKey)session.recorder.stop();},[audioKey]);
  const refreshDetail=useCallback(async(manual=false)=>{
    const current=opened.current;
    if(!current.id||pending.current||detailRequest.current)return;
    const request=new AbortController();
    detailRequest.current=request;
    if(manual)setCheckingDetail(true);
    try{
      const result=await requestJson<{success:boolean;item:PmhRecord}>(
        "/api/pmh?"+new URLSearchParams({op:"detail",id:current.id}),{signal:request.signal});
      if(request.signal.aborted||opened.current!==current)return;
      setSelected(result.item);
      setDetailError("");
    }catch(error){
      if(!request.signal.aborted&&opened.current===current)setDetailError(clientErrorMessage(error));
    }finally{
      if(detailRequest.current===request){detailRequest.current=null;if(manual)setCheckingDetail(false);}
    }
  },[]);
  useEffect(()=>{
    if(!selectedId)return;
    const timer=setInterval(()=>{if(document.visibilityState==="visible")void refreshDetail();},10000);
    return()=>clearInterval(timer);
  },[selectedId,refreshDetail]);
  useEffect(()=>()=>detailRequest.current?.abort(),[]);
  useEffect(()=>{if(!admin||!actorId||!selectedId||selectedStatus!=="Pending"||selectedClaim!==actorId)return;const t=setInterval(()=>{void post({action:"claim",id:selectedId,operationId:crypto.randomUUID()}).catch(()=>{});},20000);return()=>clearInterval(t);},[admin,selectedId,selectedStatus,selectedClaim,actorId]);
  function changed(){intent.current="";}
  function feedbackError(e:unknown){setFeedback({tone:"error",text:clientErrorMessage(e)});}
  function clearFiles(){uploadVersion.current={};setFiles({});}
  async function pick(slot:string,file?:File){
    if(!file)return;
    const versions=uploadVersion.current,version=(versions[slot]||0)+1;
    versions[slot]=version;
    try{
      const data=await fileData(file);
      if(uploadVersion.current!==versions||versions[slot]!==version)return;
      if(data.data.length>5600000)throw new Error("Tập tin còn quá lớn; xin giảm dung lượng dưới 4 MB.");
      setFiles(previous=>({...previous,[slot]:data}));changed();
    }catch(e){if(uploadVersion.current===versions&&versions[slot]===version)feedbackError(e);}
  }
  async function toggleAudio(){
    const session=audio.current;
    if(session.recorder?.state==="recording"){session.recorder.stop();return;}
    if(session.starting)return;
    session.starting=true;setMicStarting(true);const key=session.currentKey;
    try{
      if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==="undefined")throw new Error("MIC_UNAVAILABLE");
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(!session.mounted||key!==session.currentKey){stream.getTracks().forEach(track=>track.stop());return;}
      const mime=["audio/webm;codecs=opus","audio/mp4","audio/ogg;codecs=opus"].find(type=>MediaRecorder.isTypeSupported(type));
      const recorder=new MediaRecorder(stream,mime?{mimeType:mime}:undefined),chunks:Blob[]=[];
      session.stream=stream;session.recorder=recorder;session.sessionKey=key;
      recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
      recorder.onstop=()=>{
        if(session.timer)window.clearTimeout(session.timer);
        stream.getTracks().forEach(track=>track.stop());
        if(!session.mounted)return;setRecording(false);
        if(key!==session.currentKey)return;
        const type=recorder.mimeType.split(";")[0]||"audio/webm",ext=type==="audio/mp4"?"m4a":type==="audio/ogg"?"ogg":"webm";
        void pick("5",new File(chunks,"ghi-am."+ext,{type}));
      };
      setFiles(previous=>{const next={...previous};delete next["5"];return next;});changed();recorder.start();setRecording(true);
      session.timer=window.setTimeout(()=>{if(recorder.state==="recording")recorder.stop();},120000);
    }catch{
      session.stream?.getTracks().forEach(track=>track.stop());
      if(session.mounted){setRecording(false);setFeedback({tone:"error",text:"Chưa mở được micrô. Bạn có thể tải tập tin ghi âm lên."});}
    }finally{session.starting=false;if(session.mounted)setMicStarting(false);}
  }
  function stopDetailRequest(){detailRequest.current?.abort();detailRequest.current=null;setCheckingDetail(false);setDetailError("");}
  async function openRecord(record:PmhRecord){
    const version=opened.current.version+1;
    opened.current={id:record.id,version};
    stopDetailRequest();setSelected(record);setStock([]);setDenomination("");setRevealedPin("");
    setReason("");setSlots([]);setReviewChoice("approve");setReviewAi(false);setSeen({});clearFiles();changed();
    if(!canReview||record.status!=="Pending")return;
    try{
      const data=await post<{item:PmhRecord}>({action:"claim",id:record.id,operationId:crypto.randomUUID()});
      if(opened.current.version!==version){
        if(opened.current.id!==record.id)void post({action:"release",id:record.id,operationId:crypto.randomUUID()}).catch(()=>{});
        return;
      }
      stopDetailRequest();setSelected(data.item);
      const inventory=await get<{items:typeof stock;aiEnabled:boolean}>("op=inventory&id="+encodeURIComponent(record.id));
      if(opened.current.version!==version)return;
      setStock(inventory.items);setReviewAi(inventory.aiEnabled);
    }catch(e){if(opened.current.version===version)feedbackError(e);}
  }
  function closeRecord(){opened.current={id:"",version:opened.current.version+1};stopDetailRequest();if(selected && selected.claimed_by===boot?.actor.id)void post({action:"release",id:selected.id,operationId:crypto.randomUUID()}).catch(()=>{});setSelected(null);setRevealedPin("");clearFiles();changed();}
  async function togglePin(checked:boolean){
    if(!checked){setRevealedPin("");return;}
    if(pending.current||!selected||selected.deliveryPending||!selected.pin)return;
    const current=opened.current;
    pending.current=true;setRevealing(true);stopDetailRequest();
    try{
      const result=await post<{pin:string;employeeViewedAt?:string|null}>({action:"reveal-pin",id:selected.id,view:admin?"audit":"employee",operationId:crypto.randomUUID()});
      if(opened.current!==current)return;
      setRevealedPin(result.pin);
      setSelected(previous=>previous&&{...previous,employeeViewedAt:result.employeeViewedAt});
      void refresh().catch(()=>{});
    }catch(error){if(opened.current===current)feedbackError(error);}
    finally{pending.current=false;setRevealing(false);}
  }
  async function run(body:Record<string,unknown>,success:string){
    if(pending.current)return;
    pending.current=true;stopDetailRequest();setBusy(true);setFeedback({tone:"loading",text:"Đang lưu hồ sơ. Xin chờ kết quả."});
    try{
      intent.current ||= crypto.randomUUID();
      const data=await post<{item?:PmhRecord}>({...body,operationId:intent.current});
      changed();
      if(data.item){
        if(opened.current.id!==data.item.id)opened.current={id:data.item.id,version:opened.current.version+1};
        setSelected(data.item);
      }
      void refresh().catch(e=>setError(clientErrorMessage(e)));
      const receiving=!admin&&(body.action==="submit"||body.action==="resubmit")&&data.item?.status==="Pending";
      setFeedback(receiving?null:{tone:"success",text:data.message||success});
      return data;
    }catch(e){feedbackError(e);}finally{pending.current=false;setBusy(false);}
  }
  function chooseView(view: PmhEntryView) {
    if(admin)return;
    setError("");
    setList(emptyList);
    setListReady(false);
    setSubmitted(false);
    if (view==="issued"||view==="history") {
      setTab(view);
      return;
    }
    setFlow(view==="chien-gia"?"ChienGia":"NgoaiDS");
    setStep(1);setModelOld("");setModelNew("");setRamRom("");setImei("");setNewImei("");setImeiCheck(null);
    setCompetitor("ECOSWAP");setProof("image");setKind("Loại 1");setAmount("");
    clearFiles();setSeen({});changed();
    setTab("new");
  }
  function chooseReviewView(view:PmhAdminView){
    if(view===reviewView)return;
    if(onAdminViewChange){onAdminViewChange(view);return;}
    invalidateList();setReviewView(view);setStatus("");setListReady(false);setList(emptyList);setError("");
  }
  function nextStep(event:React.FormEvent){
    event.preventDefault();
    if (!boot || !modelOld.trim()) {
      feedbackError(new Error("Xin nhập tên máy cũ."));
      return;
    }
    if (!boot.models.includes(modelNew)) {
      feedbackError(new Error("Xin chọn máy mới trong danh sách gợi ý."));
      return;
    }
    if(flow==="NgoaiDS"){
      const memory=normalizePmhRamRom(ramRom);
      if(!memory){feedbackError(new Error(PMH_RAM_ROM_MESSAGE));return;}
      setRamRom(memory);
    }
    setStep(2);
  }
  async function submit(event:React.FormEvent){
    event.preventDefault();
    const missingPhoto=evidence.find(({slot})=>!files[String(slot)]);
    const message=oldImeiError||newImeiError||sameImeiError||(!seen[1]||!seen[2]?"Xin coi mẫu Ảnh 1 và Ảnh 2 trước khi gởi.":"")||(recording||micStarting?"Xin dừng ghi âm trước khi gởi hồ sơ.":"")||
      (!seen[7]?"Xin coi hình mẫu IMEI máy mới trước khi gởi hồ sơ.":"")||
      (!files.new?"Xin đính kèm hình IMEI máy mới.":"")||(missingPhoto?`Xin đính kèm mục ${missingPhoto.slot}. ${missingPhoto.label}.`:"");
    if(message){feedbackError(new Error(message));return;}
    const images=Array.from({length:flow==="ChienGia"?5:2},(_,i)=>files[String(i+1)]||null);
    const data=await run({action:"submit",form:{imei,imeiMoi:newImei,modelCu:modelOld.trim(),...(flow==="NgoaiDS"?{ramRomCu:ramRom}:{}),
      modelMoi:modelNew,loaiYeuCau:flow,doiThu:flow==="ChienGia"?competitor:"",loaiThuVao:eco?kind:"",soTienDoiThu:eco?Number(amount):0,
      samplesViewed:{1:seen[1],2:seen[2],7:seen[7]},ecoswapSampleViewed:Boolean(seen.ecoswap),mwgPosSampleViewed:Boolean(seen.pos),images,imeiMoiImage:files.new}},"Đã nhận hồ sơ.");
    if(data){clearFiles();setSubmitted(true);setTab("history");}
  }
  function uploadSupplement(slot:number){
    const base=slot===7?newPhonePhoto:oldPhonePhotos[slot-1],stored=selected?.body.images[slot-1];
    const label=slot===7?"Ảnh IMEI máy mới":stored?.type?.startsWith("audio/")?`Ghi âm ${slot}`:`Ảnh ${slot}`;
    const accept=stored?.type?.startsWith("audio/")?"audio/*":base?undefined:"image/*,application/pdf";
    return <PmhPhotoCard key={slot} label={label} accept={accept} disabled={busy} file={files[slot]} needsSample={Boolean(base&&!seen[slot])}
      onPick={file=>void pick(String(slot),file)} onSample={base?()=>showSample(label,base.samples,base.mark):undefined}/>;
  }
  function showSample(label:string,names:string[],mark?:string){setSample({label,names,mark,loaded:[],failed:false});}
  function sampleLoaded(name:string,failed=false){
    const names=sample?.names;
    setSample(current=>current&&current.names===names?{...current,loaded:failed||current.loaded.includes(name)?current.loaded:[...current.loaded,name],failed:current.failed||failed}:current);
  }
  function confirmSample(){
    if(!sample||sample.failed||sample.loaded.length!==sample.names.length)return;
    const mark=sample?.mark;
    if(mark){setSeen(previous=>({...previous,[mark]:true}));changed();}
    setSample(null);
  }
  async function openIssued(record:PmhRecord){
    try{const {item}=await get<{item:PmhRecord}>("op=detail&id="+encodeURIComponent(record.id));await openRecord(item);}
    catch(e){feedbackError(e);}
  }
  const evidence:{slot:number;label:string;samples?:string[];mark?:string;accept?:string}[]=flow==="NgoaiDS"
    ?oldPhonePhotos.map((photo,index)=>({...photo,slot:index+1}))
    :[
      ...oldPhonePhotos.map((photo,index)=>({...photo,slot:index+1})),
      eco
        ?{slot:3,label:"Chứng từ báo giá ECOSWAP",samples:["ecoswap-1","ecoswap-2"],mark:"ecoswap",accept:"image/*,application/pdf"}
        :{slot:3,label:"Tiền xác máy + Trợ giá trên ERP",samples:["erp-proof"],accept:"image/*,application/pdf"},
      eco
        ?{slot:4,label:"Chứng từ MWG_APP POS",samples:["mwg-pos-1","mwg-pos-2"],mark:"pos",accept:"image/*,application/pdf"}
        :proof==="image"
          ?{slot:4,label:"Ảnh xác thực giá đối thủ",samples:["competitor-proof"],accept:"image/*,application/pdf"}
          :{slot:5,label:"Tập tin ghi âm giá đối thủ",accept:"audio/*"},
    ];
  const Container=admin?"section":"main";
  const containerClass=admin?styles.adminWorkspace:styles.page;
  if(loading)return <Container className={containerClass}><PmhLoading/></Container>;
  if(!boot)return <Container className={containerClass}><div className={styles.warning} role="alert">{error||"Chưa mở được công cụ."}</div><button className={styles.secondary} onClick={()=>void initialize()}>Thử lại</button></Container>;
  const waiting=selected&&!admin&&(selected.status==="Pending"||selected.deliveryPending);
  const reviewLocked=busy||selected?.claimed_by!==actorId;
  const details=selected&&<>
    <dl className={styles.details}>{[["Máy cũ",selected.body.modelCu],["Máy mới",selected.body.modelMoi],["IMEI máy cũ",selected.imei],["IMEI máy mới",selected.new_imei],["Nhân viên",selected.actor],["Siêu thị",selected.store],...(selected.denomination?[["Mệnh giá PMH",selected.denomination]]:[])].map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value||"—"}</dd></div>)}</dl>
    {!waiting&&selected.reason&&<div className={styles.warning}>{selected.reason}</div>}
    <PmhEvidencePreview key={selected.id} record={selected} openFirst={canReview&&selected.status==="Pending"}/>
  </>;
  return <Container className={containerClass}>
    {admin?(!onAdminViewChange&&<header className={styles.adminHeading}><h2>Duyệt hồ sơ PMH</h2></header>)
      :<PmhPublicHeading description="Gởi hồ sơ, theo dõi xét duyệt và tra lại phiếu mua hàng.">
        <div className={styles.sessionActions}>
          {tab==="home"&&<button type="button" className={styles.historyButton} onClick={()=>chooseView("history")}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>
            Hồ sơ của tôi{recent.ready&&recent.total>0&&<span className={styles.countBadge}>{recent.total.toLocaleString("vi-VN")}</span>}
          </button>}
          {!boot.actor.pairAccess&&<AdminProfileButton staff returnTo={PMH_PATH}/>}
          <PmhUserMenu name={boot.identity?.employeeName||boot.actor.name} id={boot.actor.id} store={boot.identity?.store||boot.actor.store}
            storeName={boot.identity?.storeName} pairAccess={Boolean(boot.actor.pairAccess)} onHistory={tab!=="history"?()=>chooseView("history"):undefined}/>
        </div>
      </PmhPublicHeading>}
    {!boot.active&&<div className={styles.warning}>Công cụ mới chưa mở cấp mã. Dữ liệu đang được đối chiếu trước khi chuyển qua.</div>}
    {admin?<nav className={styles.tabs} aria-label="Duyệt và hậu kiểm PMH">
      <button type="button" className={pendingReview?styles.selected:""} aria-pressed={pendingReview} onClick={()=>chooseReviewView("pending")}>Chờ duyệt</button>
      <button type="button" className={audit?styles.selected:""} aria-pressed={audit} onClick={()=>chooseReviewView("audit")}>Tra hồ sơ & hậu kiểm</button>
      <button type="button" className={dashboard?styles.selected:""} aria-pressed={dashboard} onClick={()=>chooseReviewView("dashboard")}>Tổng quan PMH</button>
      {boot.actor.manage&&<button type="button" className={management?styles.selected:""} aria-pressed={management} onClick={()=>chooseReviewView("settings")}>Kho & cài đặt PMH</button>}
    </nav>:tab!=="home"&&<nav className={styles.tabs} aria-label="Phần công cụ PMH">
      <button type="button" onClick={()=>{setError("");setTab("home");}}>‹ Chọn nghiệp vụ</button>
      {tab==="issued"&&<button type="button" className={styles.selected} aria-current="page">Xem lại PMH đã cấp</button>}
      <button type="button" className={tab==="history"?styles.selected:""} onClick={()=>{if(tab!=="history")chooseView("history");}}>Hồ sơ của tôi</button>
    </nav>}
    {management&&<PmhManagement active={boot.active}/>}
    {dashboard&&<PmhDashboard/>}
    {!admin&&windowInfo&&<PmhWindowNotice info={windowInfo} onReload={()=>void reloadWindow()}/>}
    {error&&<div className={styles.warning} role="alert">{error}<button className={styles.secondary} onClick={()=>{setError("");void refresh().catch(feedbackError);}}>Thử lại</button></div>}
    {!admin&&tab==="home"&&<>
      <PmhMenu onChoose={chooseView}/>
      <div className={styles.pushRow}><PushToggle topic="pmh"/></div>
      <PmhRecentCases items={recent.items} total={recent.total} ready={recent.ready} error={recent.error}
        onOpen={record=>void openRecord(record)} onAll={()=>chooseView("history")}/>
    </>}
    {!admin&&tab==="new"&&!windowClosed&&<>
      <div className={styles.formHeading}>
        <h2>Khai báo và gởi hồ sơ</h2>
        <span className={styles.flowLabel}>{pmhViewTitle(flow==="ChienGia"?"chien-gia":"ngoai-danh-sach")}</span>
      </div>
      <PmhSteps step={step}/>
      <div className={styles.formLayout}>
      <div className={styles.formMain}>
      {step===1?<form key="identity" className={styles.panel} onSubmit={nextStep} onChange={changed}>
        <h2 ref={stepHeading} tabIndex={-1}>Thông tin sản phẩm</h2>
        <p className={styles.panelLead}>Chọn máy cũ khách mang tới và máy mới khách đổi lên.</p>
        {!boot.identity&&<p className={styles.warning} role="alert">{boot.identityMessage}</p>}
        <div className={styles.formGrid}>
          {flow==="ChienGia"?<>
            <label className={styles.field}>Đối thủ<select value={competitor} onChange={event=>{setCompetitor(event.target.value);clearFiles();setSeen({});}}>
              {["ECOSWAP","CPS","FPT","VIETTEL","KHAC"].map(value=><option key={value} value={value}>{value==="KHAC"?"Khác":value}</option>)}
            </select></label>
            <PmhModelPicker label="Máy cũ" placeholder="Gõ để tìm máy cũ" models={boot.oldModels} value={modelOld} onValue={value=>{setModelOld(value);changed();}}/>
          </>:<>
            <label className={styles.field}>Tên máy cũ<input value={modelOld} onChange={event=>setModelOld(event.target.value)} maxLength={250} required placeholder="Thí dụ: Samsung Galaxy A02s"/></label>
            <PmhModelPicker label="RAM / ROM" placeholder="Thí dụ 4GB/128GB" models={PMH_RAM_ROM} memory value={ramRom} onValue={setRamRom}/>
          </>}
          {eco&&<>
            <label className={styles.field}>Loại thu vào siêu thị khai báo<select value={kind} onChange={event=>setKind(event.target.value)}>
              {["Loại 1","Loại 2","Loại 3","Loại 4","Loại 5","Loại 5+"].map(value=><option key={value}>{value}</option>)}
            </select><small>Dùng để đối chiếu loại thực tế trên chứng từ MWG_APP POS.</small></label>
            <label className={styles.field}>Tiền ECOSWAP báo giá<input type="number" min="1" step="1" value={amount} onChange={event=>setAmount(event.target.value)} required/><small>Nhập số tiền bằng đồng, thí dụ 3500000.</small></label>
          </>}
          <div className={styles.formFull}><PmhModelPicker label="Máy mới đổi lên" placeholder="Gõ để tìm máy mới" models={boot.models} value={modelNew} onValue={value=>{setModelNew(value);changed();}}/></div>
        </div>
        <div className={styles.actions}><button className={styles.primary} disabled={!boot.identity||!boot.active}>Tiếp tục nhập IMEI →</button></div>
      </form>:<form key="evidence" className={styles.panel} onSubmit={event=>void submit(event)} onChange={changed}>
        <h2 ref={stepHeading} tabIndex={-1}>IMEI và hồ sơ đính kèm</h2>
        <p className={styles.panelLead}>{modelOld}{ramRom?` (${ramRom})`:""} → {modelNew}</p>
        <div className={styles.formGrid}>
          <PmhImeiInput label="IMEI máy cũ" value={imei} onValue={value=>{if(value!==imei){setImei(value);setImeiCheck(null);}}}/>
          <PmhImeiInput label="IMEI máy mới" value={newImei} onValue={setNewImei} additionalError={sameImeiError}/>
        </div>
        {preflightImei&&<div className={styles.imeiCheck} role="status" data-result={currentImeiCheck?.result}>
          {currentImeiCheck?.message??"Đang kiểm tra IMEI máy cũ…"}
        </div>}
        <div className={styles.newImeiPhoto}><PmhPhotoCard label={newPhonePhoto.label} file={files.new} disabled={busy} needsSample={!seen[7]}
          onPick={file=>void pick("new",file)} onSample={()=>showSample(newPhonePhoto.label,newPhonePhoto.samples,newPhonePhoto.mark)}/></div>
        {flow==="ChienGia"&&!eco&&<label className={styles.field}>Bằng chứng giá đối thủ<select value={proof} onChange={event=>{
          setProof(event.target.value);
          for(const slot of ["4","5"])uploadVersion.current[slot]=(uploadVersion.current[slot]||0)+1;
          setFiles(previous=>{const next={...previous};delete next["4"];delete next["5"];return next;});
        }}><option value="image">Hình xác thực</option><option value="audio">Tập tin ghi âm</option></select></label>}
        {flow==="ChienGia"&&!eco&&proof==="audio"&&<div className={styles.actions}>
          <span className={styles.hint} aria-live="polite">{recording?"Đang ghi âm · tối đa 2 phút":"Bạn có thể ghi trực tiếp hoặc chọn tập tin ghi âm."}</span>
          <button type="button" className={styles.secondary} disabled={busy||micStarting} onClick={()=>void toggleAudio()}>{recording?"Dừng ghi âm":"Ghi âm trực tiếp"}</button>
        </div>}
        <h3 className={styles.photoHeading}>Chụp hình theo mẫu</h3>
        <div className={styles.photoGrid}>{evidence.map(({slot,label,samples,mark,accept})=><PmhPhotoCard
          key={slot} number={slot} label={mark&&seen[mark]?`${label} · Đã xem mẫu`:label}
          file={files[String(slot)]} accept={accept} disabled={busy}
      needsSample={slot<=2&&!seen[slot]} onPick={file=>void pick(String(slot),file)} onSample={samples?()=>showSample(label,samples,mark):undefined}/>)}</div>
        {eco&&(!seen.ecoswap||!seen.pos)&&<p className={styles.hint}>Xin xem và xác nhận hai mẫu chứng từ trước khi gởi.</p>}
        <div className={styles.stepActions}>
          <button type="button" className={styles.secondary} disabled={busy} onClick={()=>setStep(1)}>‹ Trở lại thông tin</button>
          <button className={styles.primary} disabled={busy||recording||micStarting||Boolean(sameImeiError)||!boot.active||!boot.identity||(eco&&(!seen.ecoswap||!seen.pos))}>{busy?"Đang gởi…":"Gởi hồ sơ"}</button>
        </div>
      </form>}
      </div>
      <aside className={styles.formAside} aria-label="Tóm tắt hồ sơ">
        <section className={styles.senderCard}>
          <h3>Người gởi</h3>
          {boot.identity?<dl>
            <div><dt>Nhân viên</dt><dd>{boot.identity.employeeName||boot.actor.name}<small>NV {boot.actor.id}</small></dd></div>
            <div><dt>Siêu thị</dt><dd>{boot.identity.store}<small>{boot.identity.storeName}</small></dd></div>
          </dl>:<p>Chưa xác nhận được người gởi.</p>}
          {boot.identity&&<span className={styles.verifiedTag}>✓ Đã xác nhận</span>}
        </section>
        <section className={styles.asideCard}>
          <h3>Máy khai báo</h3>
          <dl>
            <div><dt>Máy cũ</dt><dd>{modelOld||<span className={styles.muted}>Chưa chọn</span>}</dd></div>
            {flow==="NgoaiDS"&&<div><dt>RAM / ROM</dt><dd>{ramRom||<span className={styles.muted}>Chưa nhập</span>}</dd></div>}
            {flow==="ChienGia"&&<div><dt>Đối thủ</dt><dd>{competitor==="KHAC"?"Khác":competitor}</dd></div>}
            <div><dt>Máy mới</dt><dd>{modelNew||<span className={styles.muted}>Chưa chọn</span>}</dd></div>
          </dl>
        </section>
        <section className={styles.asideCard}>
          <h3>Hồ sơ cần đính kèm</h3>
          <ul className={styles.checklist}>
            {[{key:"new",label:newPhonePhoto.label},...evidence.map(item=>({key:String(item.slot),label:item.label}))].map(item=>
              <li key={item.key} data-done={Boolean(files[item.key])}><span aria-hidden="true">{files[item.key]?"✓":""}</span>{item.label}{files[item.key]&&<span className={styles.srOnly}> (đã đính kèm)</span>}</li>)}
          </ul>
        </section>
      </aside>
      </div>
    </>}
    {(tab==="issued"||tab==="history")&&!management&&!dashboard&&<>
      {tab==="history"&&submitted&&<PmhSteps step={3}/>}
      <section className={styles.panel}>
        <h2>{tab==="issued"?"Xem lại PMH đã cấp":pendingReview?"Hồ sơ chờ duyệt":audit?"Hồ sơ đã xử lý":"Hồ sơ của tôi"}</h2>
        {tab==="issued"?<>
          <p className={styles.hint}>Tra bằng IMEI máy cũ. Chỉ hiện PMH đã cấp cho mã nhân viên và mã siêu thị đã xác nhận.</p>
          <form className={styles.lookup} onSubmit={event=>{
            event.preventDefault();
            if(pmhImeiError(issuedImei,true))return;
            setError("");
            if(issuedImei===issuedSearch)void refresh(1).catch(feedbackError);
            else{setList(emptyList);setListReady(false);setIssuedSearch(issuedImei);}
          }}>
            <PmhImeiInput label="IMEI máy cũ" value={issuedImei} onValue={setIssuedImei} historical/>
            <button className={styles.primary} disabled={Boolean(pmhImeiError(issuedImei,true))}>Tra PMH</button>
            <button type="button" className={styles.secondary} disabled={!issuedImei&&!issuedSearch} onClick={()=>{
              setIssuedImei("");
              if(issuedSearch){setError("");setList(emptyList);setListReady(false);setIssuedSearch("");}
            }}>Xem tất cả</button>
          </form>
        </>:<div className={styles.filters}>
          <input aria-label="Tra hồ sơ" placeholder="IMEI, mã nhân viên, mã siêu thị…" value={q} onChange={event=>setQ(event.target.value)}/>
          {!pendingReview&&<select aria-label="Tình trạng" value={status} onChange={event=>setStatus(event.target.value)}>
            <option value="">Mọi tình trạng</option>{Object.entries(statusNames).filter(([value])=>!audit||value!=="Pending").map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select>}
          <button className={styles.secondary} onClick={()=>void refresh().catch(feedbackError)}>Tải lại</button>
          {canReview&&audit&&<a className={styles.secondary} href={"/api/pmh/export?"+new URLSearchParams({q:search,status,audit:"1"}).toString()}>Xuất Excel</a>}
        </div>}
        {!listReady&&!error&&<p className={styles.hint} role="status">Đang đọc hồ sơ…</p>}
        {listReady&&<p className={styles.hint} aria-live="polite">{list.total.toLocaleString("vi-VN")} {tab==="issued"?"PMH đã cấp":"hồ sơ"}</p>}
        <div className={styles.list}>{list.items.map(record=><button className={styles.record} key={record.id}
          onClick={()=>void(tab==="issued"?openIssued(record):openRecord(record))}>
          <div><strong>{record.body.modelCu||record.imei}</strong>
            <small>{record.imei} · {record.flow==="ChienGia"?"Chiến giá":"Ngoài danh sách"}<br/>{new Date(record.created_at).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"})} · NV {record.actor} · ST {record.store}</small>
          </div><div className={styles.recordLabels}>
            <span className={styles.badge} data-status={record.status}>{tab==="issued"&&record.denomination?record.denomination:statusNames[record.status]||record.status}</span>
            {audit&&(record.employeeViewedAt?<span className={styles.viewedBadge}>
              Nhân viên đã xem <time dateTime={record.employeeViewedAt}>{new Date(record.employeeViewedAt).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"})}</time>
            </span>:record.status==="Approved"&&<small>Chưa có ghi nhận đã xem</small>)}
          </div>
        </button>)}{listReady&&!list.items.length&&<div className={styles.empty}>{tab==="issued"?"Chưa tìm thấy PMH đã cấp.":pendingReview&&!search?"Chưa có hồ sơ chờ duyệt.":"Chưa có hồ sơ phù hợp."}</div>}</div>
        {list.pages>1&&<div className={styles.actions}>
          <button className={styles.secondary} disabled={list.page<=1} onClick={()=>void refresh(list.page-1).catch(feedbackError)}>‹ Trước</button>
          <span>{list.page} / {list.pages}</span>
          <button className={styles.secondary} disabled={list.page>=list.pages} onClick={()=>void refresh(list.page+1).catch(feedbackError)}>Sau ›</button>
        </div>}
      </section>
    </>}
    {selected&&<Modal key={selected.id} title={waiting?"Chờ nhận PMH":"Hồ sơ PMH"} onClose={()=>{if(!busy&&!revealing)closeRecord();}}>
      {waiting?<>
        <PmhWaitingCard record={selected} checking={checkingDetail} error={detailError} onRefresh={()=>void refreshDetail(true)}/>
        <details className={styles.waitingDetails}><summary>Chi tiết hồ sơ</summary>{details}</details>
      </>:<><span className={styles.badge} data-status={selected.status}>{statusNames[selected.status]}</span>{details}</>}
      {selected.notes.length>0&&canReview&&<div className={styles.warning}>Hồ sơ chuyển từ bản cũ có dấu cần xét: {selected.notes.join(", ")}</div>}
      {!waiting&&selected.status==="Approved"&&<>
        <label className={styles.check}><input type="checkbox" checked={Boolean(revealedPin)} disabled={busy||revealing||!selected.pin||selected.deliveryPending} onChange={e=>void togglePin(e.target.checked)}/>{admin?"Hiện mã PMH để hậu kiểm":"Tôi hiểu PMH được hậu kiểm. Dùng sai mục đích có thể bị thu hồi chi phí."}</label>
        {revealing&&<p className={styles.hint} role="status">Đang mở mã PMH…</p>}
        {selected.deliveryPending?<div className={styles.warning}>Đang lưu mã; xin chờ trong giây lát. Hồ sơ sẽ tự cập nhật.</div>:revealedPin&&<PmhProtectedCode code={revealedPin}/>}
        {!admin&&selected.actor===boot.actor.id&&!selected.completed&&<>
          <label className={styles.field}>Lý do hủy, nếu không dùng mã<input value={reason} onChange={e=>{setReason(e.target.value);changed();}}/></label>
          <div className={styles.actions}><button disabled={busy||revealing||!reason.trim()} className={styles.secondary} onClick={()=>void run({action:"cancel",id:selected.id,reason},"Đã hủy hồ sơ và giữ lại lịch sử.")}>Hủy hồ sơ</button><button disabled={busy||!revealedPin||!selected.pin} className={styles.primary} onClick={()=>{void navigator.clipboard.writeText(revealedPin).then(()=>run({action:"complete",id:selected.id},"Đã sao chép và ghi nhận hoàn tất.")).catch(feedbackError);}}>Sao chép & hoàn tất</button></div>
        </>}
        {!admin&&selected.completed===1&&selected.pin&&<div className={styles.actions}><button className={styles.primary} disabled={!revealedPin} onClick={()=>void navigator.clipboard.writeText(revealedPin).then(()=>setFeedback({tone:"success",text:"Đã sao chép mã PMH."})).catch(feedbackError)}>Sao chép lại</button></div>}
      </>}
      {!admin&&selected.status==="Rejected_Soft"&&selected.actor===boot.actor.id&&<>
        <p className={styles.hint}>Hạn gởi lại {new Date(selected.deadline).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"})}. Chỉ thay đúng mục được yêu cầu.</p>
        <div className={styles.photoGrid}>{selected.reject_slots.map(uploadSupplement)}</div>
        <div className={styles.actions}><button className={styles.primary} disabled={busy||selected.reject_slots.some(slot=>!files[slot])} onClick={()=>void run({action:"resubmit",id:selected.id,files,samplesViewed:{1:seen[1],2:seen[2],7:seen[7]}},"Đã nhận hồ sơ gởi lại.")}>Gởi lại hồ sơ</button></div>
      </>}
      {canReview&&selected.status==="Pending"&&<section className={styles.manualReview} aria-label="Xử lý hồ sơ">
        <div className={styles.tabs} role="group" aria-label="Cách xử lý">
          {([['approve','Duyệt cấp'],['decline','Từ chối hoặc bổ túc']] as const).map(([choice,label])=><button type="button" key={choice} disabled={reviewLocked} aria-pressed={reviewChoice===choice} className={reviewChoice===choice?styles.selected:undefined} onClick={()=>{if(choice==="decline")setDenomination("");setReviewChoice(choice);changed();}}>{label}</button>)}
        </div>
        {reviewChoice==="approve"?<>
          <label className={styles.field}>Mệnh giá PMH<select value={denomination} disabled={reviewLocked} onChange={e=>{setDenomination(e.target.value);changed();}}><option value="">Chọn mệnh giá</option>{stock.map(item=><option key={item.denomination} value={item.denomination}>{item.denomination} · còn {item.count}</option>)}</select></label>
          <div className={styles.actions}>
            {reviewAi&&<button disabled={reviewLocked} className={styles.secondary} onClick={()=>void run({action:"rerun-ai",id:selected.id},"Đã ghi nhận lượt xét ảnh.")}>Xét ảnh lại</button>}
            <button disabled={reviewLocked||!denomination} className={styles.primary} onClick={()=>void run({action:"approve",id:selected.id,denomination},"Đã cấp PMH và ghi vào sổ.")}>Duyệt cấp PMH</button>
          </div>
        </>:<>
          <label className={styles.field}>Lý do hoặc nội dung cần bổ túc<textarea rows={3} value={reason} maxLength={2000} onChange={e=>{setReason(e.target.value);changed();}}/></label>
          <div className={styles.reviewReasons} role="group" aria-label="Câu mẫu từ chối hoặc bổ túc">
            <span>Câu mẫu</span>
            {reviewReasonExamples.map(({label,text})=>{
              const current=reason.trimEnd(),next=current?`${current}\n${text}`:text;
              return <button type="button" key={label} className={styles.secondary}
                disabled={reviewLocked||next.length>2000||current.split("\n").includes(text)} onClick={()=>{setReason(next);changed();}}>{label}</button>;
            })}
          </div>
          <div className={styles.reviewSlots}>
            {[...selected.body.images.flatMap((file,index)=>file?.url?[{slot:index+1,label:file.type?.startsWith("audio/")?`ghi âm ${index+1}`:`Ảnh ${index+1}`}]:[]),{slot:7,label:"ảnh IMEI máy mới"}].map(({slot,label})=><label className={styles.check} key={slot}>
              <input type="checkbox" checked={slots.includes(slot)} onChange={()=>{setSlots(previous=>previous.includes(slot)?previous.filter(n=>n!==slot):[...previous,slot]);changed();}}/>Gởi lại {label}
            </label>)}
          </div>
          <div className={styles.actions}>
            <button disabled={reviewLocked||!reason.trim()} className={styles.secondary} onClick={()=>void run({action:"reject",id:selected.id,reason},"Đã ghi nhận từ chối.")}>Từ chối</button>
            <button disabled={reviewLocked||!reason.trim()||!slots.length} className={styles.primary} onClick={()=>void run({action:"soft",id:selected.id,reason,slots},"Đã yêu cầu bổ túc trong 15 phút.")}>Yêu cầu bổ túc</button>
          </div>
        </>}
      </section>}
      {canReview&&<PmhAudit key={selected.id} id={selected.id}/>}
    </Modal>}
    {sample&&<Modal title={`Hình mẫu · ${sample.label}`} onClose={()=>setSample(null)}>
      <div className={styles.sampleImages}>{sample.names.map(name=><NextImage key={name} src={`/api/pmh/sample?name=${name}`} alt={sample.label} width={1200} height={900} onLoad={()=>sampleLoaded(name)} onError={()=>sampleLoaded(name,true)} unoptimized/>)}</div>
      {sample.failed&&<p role="alert" className={styles.warning}>Chưa tải được hình mẫu. Xin đóng khung này rồi mở lại.</p>}
      <div className={styles.actions}><button className={styles.primary} disabled={sample.failed||sample.loaded.length!==sample.names.length} onClick={confirmSample}>Đã coi mẫu</button></div>
    </Modal>}
    {feedback&&<UiFeedbackDialog tone={feedback.tone} onDismiss={()=>setFeedback(null)}>{feedback.text}</UiFeedbackDialog>}
  </Container>;
}
