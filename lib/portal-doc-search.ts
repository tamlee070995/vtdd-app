// Tìm trong nội dung các trang tài liệu đã xuất bản (bản nháp và trang chưa xuất bản không bao giờ được trả về).
export type SearchableDoc = { slug: string; title: string; summary: string; body: string; published: boolean };
export type DocHit = { title: string; href: string; snippet: string };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", bull: "•", middot: "·", deg: "°", times: "×", copy: "©", reg: "®", eth: "ð", ETH: "Ð" };
// Trình soạn thảo lưu chữ có dấu dạng &agrave; &yacute;…: ghép chữ cái với dấu tương ứng.
const MARKS: Record<string, string> = { grave: "̀", acute: "́", circ: "̂", tilde: "̃", uml: "̈" };
function namedEntity(name: string) {
  if (ENTITIES[name] !== undefined) return ENTITIES[name];
  if (ENTITIES[name.toLowerCase()] !== undefined && name.length > 1) return ENTITIES[name.toLowerCase()];
  const match = name.match(/^([a-zA-Z])(grave|acute|circ|tilde|uml)$/);
  return match ? (match[1] + MARKS[match[2]]).normalize("NFC") : undefined;
}
export function htmlToText(html: string) {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (match, code: string) => code[0] === "#"
      ? String.fromCodePoint(parseInt(code[1] === "x" || code[1] === "X" ? code.slice(2) : code.slice(1), code[1] === "x" || code[1] === "X" ? 16 : 10))
      : namedEntity(code) ?? match)
    .replace(/\s+/g, " ").trim();
}

// Bỏ dấu nhưng giữ nguyên độ dài chuỗi để cắt đoạn trích đúng vị trí.
export function foldVietnamese(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").normalize("NFC");
}
function foldKeepLength(value: string) {
  return Array.from(value, char => { const folded = foldVietnamese(char); return folded.length === 1 ? folded : char.toLowerCase(); }).join("");
}

export function searchDocs(docs: SearchableDoc[], query: string, limit = 4): DocHit[] {
  const terms = foldVietnamese(query).split(/\s+/).filter(term => term.length >= 2).slice(0, 6);
  if (!terms.length) return [];
  const hits: (DocHit & { score: number })[] = [];
  for (const doc of docs) {
    if (!doc.published) continue;
    const text = htmlToText(doc.body);
    const head = foldVietnamese(`${doc.title} ${doc.summary}`), folded = foldKeepLength(text);
    if (!terms.every(term => head.includes(term) || folded.includes(term))) continue;
    const position = Math.max(0, Math.min(...terms.map(term => { const at = folded.indexOf(term); return at < 0 ? Infinity : at; })));
    const start = Number.isFinite(position) ? Math.max(0, position - 50) : 0;
    const snippet = text ? `${start ? "…" : ""}${text.slice(start, start + 160).trim()}${start + 160 < text.length ? "…" : ""}` : doc.summary;
    hits.push({ title: doc.title, href: `/p/${doc.slug}`, snippet, score: terms.filter(term => head.includes(term)).length });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit).map(({ title, href, snippet }) => ({ title, href, snippet }));
}
