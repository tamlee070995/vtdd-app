"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import PasswordInput from "@/components/PasswordInput";
import AuthLayout, { AuthArrow } from "./AuthLayout";
import styles from "./Auth.module.css";

type AdminLoginFormProps = {
  initialError?: string;
  initialSuccess?: string;
};

export default function AdminLoginForm({ initialError = "", initialSuccess = "" }: AdminLoginFormProps) {
  const router = useRouter();
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const [maNV, setMaNV] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError);
  const [success, setSuccess] = useState(initialSuccess);
  const [loading, setLoading] = useState(false);
  const [successLoading, setSuccessLoading] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  useEffect(() => {
    router.prefetch("/admin");
  }, [router]);

  function handleMaNVKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      passwordRef.current?.focus();
    }
  }

  function checkCapsLock(e: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(e.getModifierState("CapsLock"));
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    const cleanMaNV = maNV.trim();
    const cleanPassword = password.trim();
    setSuccess("");

    if (!cleanMaNV || !cleanPassword) {
      setError("Xin nhập mã nhân viên và mật khẩu.");
      return;
    }

    try {
      setError("");
      setLoading(true);

      const res = await fetch("/api/auth/admin-login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
        cache: "no-store",
        credentials: "same-origin",
        body: JSON.stringify({ maNV: cleanMaNV, password: cleanPassword }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok || !data?.success) {
        setError(data?.message || "Không đăng nhập được Admin.");
        setLoading(false);
        return;
      }

      setSuccessLoading(true);
      router.replace(data.redirectTo || "/admin");
      router.refresh();
    } catch {
      setError("Lỗi kết nối. Xin thử lại.");
      setLoading(false);
      setSuccessLoading(false);
    }
  }

  return (
    <AuthLayout headingId="admin-login-title" title="Đăng nhập quản trị"
      description="Nhập thông tin tài khoản quản trị để tiếp tục.">
      <form onSubmit={handleSubmit} noValidate>
        <div className={styles.field}>
          <label htmlFor="admin-maNV">Mã nhân viên quản trị</label>
          <input
            id="admin-maNV"
            name="maNV"
            type="text"
            inputMode="text"
            placeholder=" "
            autoComplete="username"
            value={maNV}
            onChange={(e) => setMaNV(e.target.value)}
            onKeyDown={handleMaNVKeyDown}
            disabled={loading || successLoading}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="admin-password">Mật khẩu</label>
          <PasswordInput
            ref={passwordRef}
            id="admin-password"
            name="password"
            placeholder=" "
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={checkCapsLock}
            onKeyUp={checkCapsLock}
            onBlur={() => setCapsLock(false)}
            aria-describedby={capsLock ? "admin-login-caps" : undefined}
            disabled={loading || successLoading}
          />
        </div>
        {capsLock ? <p id="admin-login-caps" className={styles.caps}>Caps Lock đang bật.</p> : null}

        {error ? <p className={styles.error} role="alert">{error}</p> : success &&
          <p className={styles.success} role="status">{success}</p>}

        <button className={styles.submit} type="submit" disabled={loading || successLoading}>
          {successLoading
            ? "Đang mở trang quản trị..."
            : loading
              ? "Đang xác thực..."
              : "Đăng nhập"}
          {loading || successLoading ? <span className={styles.spinner} aria-hidden="true" /> : (
            <AuthArrow />
          )}
        </button>
      </form>
      <div className={styles.links}>
        <Link href="/admin/forgot-password">Quên mật khẩu</Link>
        <Link href="/"><span aria-hidden="true">← </span>Trang chủ</Link>
      </div>

      {successLoading ? (
        <div className={styles.handoff} role="status">
          <div className={styles.handoffCard}>
            <span className={styles.spinner} aria-hidden="true" />
            <b>Đăng nhập thành công</b>
            <p>Đang mở trang quản trị, xin chờ...</p>
          </div>
        </div>
      ) : null}
    </AuthLayout>
  );
}
