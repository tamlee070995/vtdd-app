import PmhEntry from "@/components/PmhEntry";
import PmhWorkspace from "@/components/PmhWorkspace";
import AdminProfileButton from "@/components/AdminProfileButton";
import { currentPmhActor } from "@/lib/pmh-auth";
import { getPmhEntryView,PmhError } from "@/lib/pmh-contract";
import { PMH_PATH } from "@/lib/pmh-path";
export const dynamic="force-dynamic",runtime="nodejs";
export const metadata={title:"Hỗ trợ thu cũ đổi mới"};
export default async function PmhPage({searchParams}:{searchParams:Promise<{view?:string}>}){
  const initialView=getPmhEntryView((await searchParams).view);
  try{await currentPmhActor();}
  catch(error){if(error instanceof PmhError&&error.code==="STAFF_SETUP_REQUIRED")return <main><AdminProfileButton required returnTo={PMH_PATH} staff /></main>;return <PmhEntry initialView={initialView}/>;}
  return <PmhWorkspace initialView={initialView}/>;
}
