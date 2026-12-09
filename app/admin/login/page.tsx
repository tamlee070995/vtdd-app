import AdminLoginForm from "@/components/AdminLoginForm";
import type { Metadata } from "next";

type PageProps = {
  searchParams?: Promise<{ error?: string; success?: string }>;
};

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Đăng nhập quản trị" };

export default async function AdminLoginPage({ searchParams }: PageProps) {
  const params = searchParams ? await searchParams : {};
  const error = typeof params?.error === "string" ? params.error : "";
  const success = typeof params?.success === "string" ? params.success : "";

  return <AdminLoginForm initialError={error} initialSuccess={success} />;
}
