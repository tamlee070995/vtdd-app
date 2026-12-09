import type { MetadataRoute } from "next";

const SITE = "https://vienthongdidong.com";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/tra-gia-thu-cu", "/sticker-tcdm", "/p/quy-trinh-thu-cu", "/p/may-moi", "/p/may-cu", "/p/demo", "/install-app"]
    .map(path => ({ url: `${SITE}${path}`, changeFrequency: path === "/tra-gia-thu-cu" ? "daily" : "weekly", priority: path === "/" ? 1 : 0.7 }));
}
