import type { Metadata } from "next";
import Link from "next/link";
import AuthLayout, { AuthArrow } from "@/components/AuthLayout";
import OtpCountdown from "@/components/OtpCountdown";
import PasswordInput from "@/components/PasswordInput";
import styles from "@/components/Auth.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quên mật khẩu quản trị" };

function getParam(value?: string | string[]) {
  return Array.isArray(value) ? value[0] || "" : value || "";
}

export default async function AdminForgotPasswordPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = searchParams ? await searchParams : {};
  const error = getParam(params.error);
  const success = getParam(params.success);
  const sent = getParam(params.sent) === "1";
  const maNV = getParam(params.maNV);
  const retryAfterSec = Number(getParam(params.retryAfterSec));
  const retry = Number.isFinite(retryAfterSec) && retryAfterSec > 0 ? retryAfterSec : 0;

  return (
    <AuthLayout headingId="admin-recovery-title"
      title={sent ? "Đặt lại mật khẩu" : "Quên mật khẩu quản trị"}
      description={sent
        ? "Nhập mã OTP đã gởi tới Gmail và chọn mật khẩu mới."
        : "Nhập mã nhân viên và Gmail đã đăng ký để nhận mã OTP."}>
      <p className={styles.step}>{sent ? "Bước 2 / 2 · Đặt lại mật khẩu" : "Bước 1 / 2 · Nhận mã OTP"}</p>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {success && <p className={styles.success} role="status">{success}</p>}
      {retry > 0 && <p className={styles.warning}>Xin chờ khoảng {Math.ceil(retry / 60)} phút nữa trước khi gởi lại OTP.</p>}
      {sent && <OtpCountdown seconds={retry || 600} />}

      {sent ? (
        <form key="reset" action="/api/auth/admin-forgot-password/reset" method="post">
          <div className={styles.field}>
            <label htmlFor="recovery-employee">Mã nhân viên</label>
            <input id="recovery-employee" name="maNV" value={maNV} placeholder=" " autoComplete="username" readOnly />
          </div>
          <div className={styles.field}>
            <label htmlFor="recovery-otp">Mã OTP</label>
            <input id="recovery-otp" name="otp" placeholder=" " inputMode="numeric" autoComplete="one-time-code" required />
          </div>
          <div className={styles.field}>
            <label htmlFor="recovery-password">Mật khẩu mới</label>
            <PasswordInput id="recovery-password" name="password" placeholder=" " autoComplete="new-password"
              aria-describedby="recovery-password-rule" required />
          </div>
          <div className={styles.field}>
            <label htmlFor="recovery-confirm">Xác nhận mật khẩu</label>
            <PasswordInput id="recovery-confirm" name="confirmPassword" placeholder=" " autoComplete="new-password" required />
          </div>
          <p id="recovery-password-rule" className={styles.hint}>
            Dùng ít nhất 6 ký tự, có chữ hoa, chữ thường, số và một ký tự trong ! @ #.
          </p>
          <button className={styles.submit} type="submit">Đặt lại mật khẩu <AuthArrow /></button>
        </form>
      ) : (
        <form key="request" action="/api/auth/admin-forgot-password/request" method="post">
          <div className={styles.field}>
            <label htmlFor="recovery-employee">Mã nhân viên</label>
            <input id="recovery-employee" name="maNV" defaultValue={maNV} placeholder=" " autoComplete="username" required />
          </div>
          <div className={styles.field}>
            <label htmlFor="recovery-gmail">Gmail đã đăng ký</label>
            <input id="recovery-gmail" name="gmail" type="email" placeholder=" " autoComplete="email" required />
          </div>
          <button className={styles.submit} type="submit">Gởi mã xác thực <AuthArrow /></button>
        </form>
      )}
      <div className={styles.links}>
        <Link href="/admin/login"><span aria-hidden="true">←</span> Quay lại đăng nhập</Link>
        {sent && <Link href={{ pathname: "/admin/forgot-password", query: { maNV } }}>Yêu cầu mã mới</Link>}
      </div>
    </AuthLayout>
  );
}
