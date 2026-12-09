"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import PasswordInput from "@/components/PasswordInput";
import { AuthArrow } from "./AuthLayout";
import styles from "./Auth.module.css";

type StaffLoginFormProps = {
  initialError?: string;
  next?: string;
};

export default function StaffLoginForm({ initialError = "", next = "" }: StaffLoginFormProps) {
  const [maNV, setMaNV] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (loading) {
      return;
    }

    const cleanMaNV = maNV.trim();
    const cleanPassword = password.trim();

    if (!cleanMaNV || !cleanPassword) {
      setError("Xin nhập mã nhân viên và mật khẩu.");
      return;
    }

    try {
      setError("");
      setLoading(true);

      const res = await fetch("/api/auth/staff-login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "Cache-Control": "no-store",
        },
        cache: "no-store",
        credentials: "same-origin",
        body: JSON.stringify({ maNV: cleanMaNV, password: cleanPassword, next }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok || !data?.success) {
        setError(data?.message || "Không đăng nhập được. Xin thử lại.");
        setLoading(false);
        return;
      }

      window.location.assign(data.redirectTo || next || "/cong-cu-ho-tro");
    } catch {
      setError("Không đăng nhập được. Xin kiểm tra kết nối và thử lại.");
      setLoading(false);
    }
  }

  return (
    <>
      <form action="/api/auth/staff-login" method="POST" noValidate onSubmit={handleSubmit}>
        {next ? <input type="hidden" name="next" value={next} /> : null}

        <div className={styles.field}>
          <label htmlFor="maNV">Mã nhân viên</label>
          <input
            id="maNV"
            name="maNV"
            type="text"
            inputMode="text"
            placeholder=" "
            autoComplete="username"
            value={maNV}
            onChange={(e) => setMaNV(e.target.value)}
            readOnly={loading}
            aria-disabled={loading}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="password">Mật khẩu</label>
          <PasswordInput
            id="password"
            name="password"
            placeholder=" "
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            readOnly={loading}
            aria-disabled={loading}
          />
        </div>

        {error && <p className={styles.error} role="alert">{error}</p>}

        <button className={styles.submit} type="submit" disabled={loading} aria-busy={loading}>
          {loading ? "Đang xác thực…" : "Đăng nhập"} {loading ? <span className={styles.spinner} aria-hidden="true" /> : <AuthArrow />}
        </button>
      </form>

      <div className={styles.links}>
        <Link href="/" aria-disabled={loading}><span aria-hidden="true">←</span> Trang chủ</Link>
        <Link href="/forgot-password" aria-disabled={loading}>
          Quên mật khẩu
        </Link>
      </div>
    </>
  );
}
