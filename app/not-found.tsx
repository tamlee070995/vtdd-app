import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Không tìm thấy trang", robots: { index: false } };

export default function NotFound() {
  return <main className="ui-error-page"><section className="ui-error-card" role="alert"><span className="ui-error-mark" aria-hidden="true">?</span><h1>Không tìm thấy trang</h1><p>Đường dẫn này không có hoặc đã được dời đi chỗ khác. Xin kiểm tra lại đường dẫn, hoặc trở về trang chủ để tìm công cụ cần dùng.</p><div className="ui-error-actions"><Link className="ui-button" href="/">Về trang chủ</Link><Link className="ui-button ui-button-secondary" href="/tra-gia-thu-cu">Tra giá thu cũ</Link></div></section></main>;
}
