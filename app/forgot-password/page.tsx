"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import AuthLayout, { AuthArrow } from "@/components/AuthLayout";
import PasswordInput from "@/components/PasswordInput";
import styles from "@/components/Auth.module.css";

export default function ForgotPasswordPage() {
  const [maNV, setMaNV] = useState("");
  const [gmail, setGmail] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [step, setStep] = useState<"request" | "reset">("request");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState<"error" | "success" | "">("");
  const [resendCountdown, setResendCountdown] = useState(0);

  useEffect(() => {
  if (resendCountdown <= 0) return;

  const timer = window.setInterval(() => {
    setResendCountdown((v) => Math.max(0, v - 1));
  }, 1000);

  return () => window.clearInterval(timer);
}, [resendCountdown]);

  function showMsg(type: "error" | "success", text: string) {
    setMessageType(type);
    setMessage(text);
  }

  async function requestOtp() {
    const nv = maNV.trim();
    const email = gmail.trim().toLowerCase();

    if (!nv || !email) {
      showMsg("error", "Xin nhập mã nhân viên và Gmail đã đăng ký.");
      return;
    }

    setLoading(true);
    setMessage("");

    try {
      const res = await fetch("/api/auth/forgot-password/request", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
        cache: "no-store",
        body: JSON.stringify({ maNV: nv, gmail: email }),
      });

      const data = await res.json();

      if (!data.success) {
        if (data.retryAfterSec) {
            setResendCountdown(Number(data.retryAfterSec || 0));
        }

        showMsg("error", data.message || "Không gởi được mã xác thực.");
        setLoading(false);
        return;
        }

      showMsg("success", data.message || "Đã gởi mã xác thực.");
        setStep("reset");
        setResendCountdown(Number(data.retryAfterSec || 600));
        setLoading(false);
    } catch {
      showMsg("error", "Lỗi kết nối. Xin thử lại.");
      setLoading(false);
    }
  }

  async function resetPassword() {
    if (!maNV.trim() || !otp.trim() || !newPassword || !confirmPassword) {
      showMsg("error", "Xin nhập đầy đủ thông tin.");
      return;
    }

    setLoading(true);
    setMessage("");

    try {
      const res = await fetch("/api/auth/forgot-password/reset", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
        cache: "no-store",
        body: JSON.stringify({
          maNV: maNV.trim(),
          otp: otp.trim(),
          newPassword,
          confirmPassword,
        }),
      });

      const data = await res.json();

      if (!data.success) {
        showMsg("error", data.message || "Không đặt lại được mật khẩu.");
        setLoading(false);
        return;
      }

      showMsg("success", data.message || "Đã đặt lại mật khẩu.");
      setLoading(false);

      setTimeout(() => {
        window.location.href = "/login";
      }, 1400);
    } catch {
      showMsg("error", "Lỗi kết nối. Xin thử lại.");
      setLoading(false);
    }
  }

  const countdown = `${Math.floor(resendCountdown / 60)}:${String(resendCountdown % 60).padStart(2, "0")}`;

  return (
    <AuthLayout theme="staff" headingId="staff-recovery-title" heroTitle={["Cổng nội bộ", "nhân viên"]}
      title={step === "request" ? "Quên mật khẩu" : "Đặt lại mật khẩu"}
      description={step === "request"
        ? "Nhập mã nhân viên và Gmail đã đăng ký để nhận mã OTP."
        : "Nhập mã OTP đã gởi tới Gmail và chọn mật khẩu mới."}>
      <p className={styles.step}>{step === "request" ? "Bước 1 / 2 · Nhận mã OTP" : "Bước 2 / 2 · Đặt lại mật khẩu"}</p>
      {message && <p className={messageType === "success" ? styles.success : styles.error} role={messageType === "success" ? "status" : "alert"}>{message}</p>}

      <form noValidate onSubmit={event => { event.preventDefault(); if (step === "request") requestOtp(); else resetPassword(); }}>
        <div className={styles.field}>
          <label htmlFor="staff-recovery-employee">Mã nhân viên</label>
          <input id="staff-recovery-employee" value={maNV} onChange={(e) => setMaNV(e.target.value)} placeholder=" "
            autoComplete="username" readOnly={step === "reset"} required />
        </div>
        {step === "request" ? (
          <div className={styles.field}>
            <label htmlFor="staff-recovery-gmail">Gmail đã đăng ký</label>
            <input id="staff-recovery-gmail" type="email" value={gmail} onChange={(e) => setGmail(e.target.value)} placeholder=" "
              autoComplete="email" required />
          </div>
        ) : (
          <>
            <div className={styles.field}>
              <label htmlFor="staff-recovery-otp">Mã OTP trong Gmail</label>
              <input id="staff-recovery-otp" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder=" "
                inputMode="numeric" autoComplete="one-time-code" required />
            </div>
            <div className={styles.field}>
              <label htmlFor="staff-recovery-password">Mật khẩu mới</label>
              <PasswordInput id="staff-recovery-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder=" "
                autoComplete="new-password" aria-describedby="staff-recovery-rule" required />
            </div>
            <div className={styles.field}>
              <label htmlFor="staff-recovery-confirm">Xác nhận mật khẩu mới</label>
              <PasswordInput id="staff-recovery-confirm" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder=" "
                autoComplete="new-password" required />
            </div>
            <p id="staff-recovery-rule" className={styles.hint}>
              Dùng ít nhất 6 ký tự, có chữ hoa, chữ thường, số và một ký tự trong ! @ #.
            </p>
          </>
        )}
        <button className={styles.submit} type="submit" disabled={loading}>
          {step === "request"
            ? (loading ? "Đang gởi mã…" : <>Gởi mã xác thực <AuthArrow /></>)
            : (loading ? "Đang đặt lại…" : <>Đặt lại mật khẩu <AuthArrow /></>)}
        </button>
      </form>

      <div className={styles.links}>
        <Link href="/login"><span aria-hidden="true">←</span> Quay lại đăng nhập</Link>
        {step === "reset" && (
          <button type="button" onClick={requestOtp} disabled={loading || resendCountdown > 0}>
            {resendCountdown > 0 ? `Gởi lại mã sau ${countdown}` : "Gởi lại mã OTP"}
          </button>
        )}
      </div>
    </AuthLayout>
  );
}
