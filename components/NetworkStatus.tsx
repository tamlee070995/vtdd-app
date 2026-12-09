"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { portalText } from "@/lib/portal-strings.vi";

export default function NetworkStatus() {
  const [offline, setOffline] = useState(false);
  const pathname = usePathname();
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false);
    const frame = requestAnimationFrame(update);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);
  if (!offline) return null;
  return <aside className="ui-offline" role="status">{pathname === "/" ? <b>{portalText.offline}</b> :
    <><b>Mất kết nối mạng</b><span>Nội dung bạn đang nhập vẫn được giữ. Kiểm tra WiFi hoặc dữ liệu di động để tiếp tục.</span></>}</aside>;
}
