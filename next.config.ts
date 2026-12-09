import type { NextConfig } from "next";
import { LEGACY_PMH_PATH, PMH_PATH } from "./lib/pmh-path";

const securityHeaders = [
  { key: "X-DNS-Prefetch-Control", value: "off" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), bluetooth=(), serial=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "frame-src 'self' https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com",
      "img-src 'self' data: blob: https:",
      "media-src 'self' data: blob: https:",
      "connect-src 'self' https:",
      "font-src 'self' data: https:",
      "style-src 'self' 'unsafe-inline' https:",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https:",
      "worker-src 'self' blob:",
    ].join("; "),
  },
];

const noStoreHeaders = [
  { key: "Cache-Control", value: "no-store, no-cache, must-revalidate" },
  { key: "Pragma", value: "no-cache" },
  { key: "Expires", value: "0" },
  { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
];

const nextConfig: NextConfig = {
  async redirects() {
    return [
      { source: LEGACY_PMH_PATH, destination: PMH_PATH, permanent: true },
      // Hai công cụ cũ đã gộp vào trang Hỗ trợ thu cũ đổi mới.
      { source: "/cong-cu-ho-tro/chien-gia", destination: `${PMH_PATH}?view=chien-gia`, permanent: true },
      { source: "/cong-cu-ho-tro/may-ngoai-danh-sach", destination: `${PMH_PATH}?view=ngoai-danh-sach`, permanent: true },
      {
        source: "/tradein-price/sticker-tcdm",
        destination: "/sticker-tcdm",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/api/:path*", headers: noStoreHeaders },
      { source: "/admin", headers: noStoreHeaders },
      { source: "/admin/:path*", headers: noStoreHeaders },
      { source: "/staff", headers: noStoreHeaders },
      { source: "/staff/:path*", headers: noStoreHeaders },
      { source: "/cong-cu-ho-tro", headers: noStoreHeaders },
      { source: "/cong-cu-ho-tro/:path*", headers: noStoreHeaders },
      { source: PMH_PATH, headers: noStoreHeaders },
    ];
  },
};

export default nextConfig;
