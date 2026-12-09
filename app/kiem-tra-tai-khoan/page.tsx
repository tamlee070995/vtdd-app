"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import AuthLayout from "@/components/AuthLayout";
import styles from "@/components/Auth.module.css";
import { clientErrorMessage, requestJson } from "@/lib/client-request";

export default function AccountCheckPage() {
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy)return;
    const maNV=new FormData(event.currentTarget).get("maNV");
    setBusy(true);setMessage("");setError("");
    try{
      const result=await requestJson<{success:boolean;exists:boolean}>("/api/auth/staff-account-check", {
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({maNV}),
      });
      setMessage(result.exists?"Mã nhân viên đã có tài khoản.":"Chưa có tài khoản cho mã này. Xin liên lạc Quản trị.");
    }catch(cause){setError(clientErrorMessage(cause));}
    finally{setBusy(false);}
  }
  return <AuthLayout theme="staff" headingId="account-check-title" title="Kiểm tra tài khoản"
    heroTitle={["Cổng nội bộ","nhân viên"]} description="Kiểm tra mã nhân viên đã được cấp tài khoản hay chưa.">
    <form onSubmit={submit}>
      <div className={styles.field}><label htmlFor="staff-account-code">Mã nhân viên</label>
        <input id="staff-account-code" name="maNV" placeholder=" " inputMode="numeric" pattern="[0-9]+" required maxLength={20}/>
      </div>
      {message&&<p className={styles.success} role="status">{message}</p>}
      {error&&<p className={styles.error} role="alert">{error}</p>}
      <button className={styles.submit} type="submit" disabled={busy}>{busy?"Đang kiểm tra…":"Kiểm tra"}</button>
    </form>
    <div className={styles.links}><Link href="/login">Về trang đăng nhập</Link></div>
  </AuthLayout>;
}
