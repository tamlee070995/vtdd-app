const assert = require('node:assert/strict');
const { test } = require('node:test');
const load = require('../scripts/pmh-runtime-loader.cjs');
const { searchDocs, htmlToText } = load('lib/portal-doc-search.ts');
const docs = [
  { slug: 'may-moi', title: 'Chính sách bảo hành', summary: 'Bảo hành theo ngành hàng', body: '<p>Đổi trả trong <b>30 ngày</b> nếu lỗi nhà sản xuất &amp; còn hộp.</p>', published: true },
  { slug: 'may-cu', title: 'Máy cũ', summary: '', body: '<p>Bí mật nháp: đổi trả 30 ngày</p>', published: false },
];
test('only published documents are searched, without accents', () => {
  const hits = searchDocs(docs, 'doi tra 30 ngay');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].href, '/p/may-moi');
  assert.match(hits[0].snippet, /Đổi trả trong 30 ngày/);
});
test('html is reduced to plain text and short queries return nothing', () => {
  assert.equal(htmlToText('<p>A &amp; B</p><script>x()</script>'), 'A & B');
  assert.deepEqual(searchDocs(docs, 'a'), []);
  assert.deepEqual(searchDocs(docs, 'khong co tu nay'), []);
});
test('accented named entities from the editor are decoded and searchable', () => {
  assert.equal(htmlToText('<p>Xử l&yacute; ph&aacute;t sinh &Agrave; &ocirc;</p>'), 'Xử lý phát sinh À ô');
  const hits = searchDocs([{ slug: 'may-cu', title: 'Máy cũ', summary: '', body: '<p>Bảo h&agrave;nh phụ kiện</p>', published: true }], 'bảo hành phụ kiện');
  assert.equal(hits.length, 1);
  assert.match(hits[0].snippet, /Bảo hành phụ kiện/);
});
