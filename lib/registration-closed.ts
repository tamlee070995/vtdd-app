import { NextResponse } from "next/server";

export function registrationClosed() {
  return NextResponse.json({ success: false, message: "Tài khoản nhân viên do Quản trị cấp." }, { status: 410, headers: { "Cache-Control": "no-store" } });
}
