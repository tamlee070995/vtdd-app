import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import AdminConsole from "@/components/AdminConsole";
import AdminProfileButton from "@/components/AdminProfileButton";
import { requireAdminPage } from "@/lib/admin-auth";
import { ensureStaffAdminHeaders } from "@/lib/staff-store";
import { checkinEnabled } from "@/lib/checkin-mode";
import { tradeinFeeLive } from "@/lib/tradein-fee-mode";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quản trị vận hành" };

export default async function AdminPage() {
  const admin = await requireAdminPage();
  if (!admin) redirect("/admin/login");
  await ensureStaffAdminHeaders();

  return <main className={styles.page}>
    <a href="#admin-workspace" className={styles.skip}>Đến vùng làm việc</a>
    <header className={styles.topbar}>
      <div className={styles.barContent}>
        <Link href="/admin" className={styles.brand}>
          <Image src="/brand/vtdd-logo-header-v3.webp" width={38} height={38} alt="" />
          <span><b>Quản trị vận hành</b><small>Viễn Thông Di Động</small></span>
        </Link>
        <div className={styles.session}>
          <div className={styles.account}>
            <b>{admin.name}</b>
            <small>{admin.permission === "admin" ? "Quản trị" : "Điều hành"} · {admin.maNV}</small>
          </div>
          <div className={styles.actions}>
            <Link href="/">Cổng chính</Link>
            <AdminProfileButton />
            <a href="/api/auth/admin-logout">Đăng xuất</a>
          </div>
        </div>
      </div>
    </header>
    <div className={styles.body}>
      <AdminConsole
        adminRole={admin.permission}
        adminName={admin.name}
        adminCode={admin.maNV}
        adminModules={admin.modules.join(",")}
        adminActions={admin.actions.join(",")}
        adminHasExplicitActions={admin.hasExplicitActions}
        checkinOnWeb={checkinEnabled()}
        feeOnWeb={tradeinFeeLive()}
      />
    </div>
  </main>;
}
