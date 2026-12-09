import type { Metadata } from "next";
import AuthLayout from "@/components/AuthLayout";
import StaffLoginForm from "@/components/StaffLoginForm";

type PageProps = {
  searchParams?: Promise<{ error?: string; next?: string }>;
};

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Đăng nhập nhân viên" };

export default async function LoginPage({ searchParams }: PageProps) {
  const params = searchParams ? await searchParams : {};
  const error = typeof params?.error === "string" ? params.error : "";
  const next = typeof params?.next === "string" ? params.next : "";

  return <AuthLayout theme="staff" headingId="staff-login-title" title="Đăng nhập nhân viên"
    heroTitle={["Cổng nội bộ", "nhân viên"]} description="Dùng mã nhân viên để vào các công cụ được cấp quyền.">
    <StaffLoginForm initialError={error} next={next} />
  </AuthLayout>;
}
