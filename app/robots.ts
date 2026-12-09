import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{
      userAgent: "*",
      allow: "/",
      disallow: ["/admin", "/api/", "/login", "/forgot-password", "/kiem-tra-tai-khoan", "/huong-dan-noi-bo", "/thu-cu-doi-moi/pmh", "/cong-cu-ho-tro/"],
    }],
    sitemap: "https://vienthongdidong.com/sitemap.xml",
  };
}
